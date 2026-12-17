"""Verified UTC partitions. No provider calls inside a database transaction."""

import asyncio
import hashlib
import io
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pyarrow as pa
import pyarrow.parquet as pq
from sqlalchemy import text

SCHEMA = pa.schema(
    [
        ("id", pa.string()),
        ("workspace_id", pa.string()),
        ("service_id", pa.string()),
        ("issue_id", pa.string()),
        ("occurred_at", pa.timestamp("us", tz="UTC")),
        ("level", pa.string()),
        ("is_request", pa.bool_()),
        ("http_status", pa.int32()),
        ("duration_ms", pa.float64()),
    ]
)

# Allow-list typed fields. Free text, paths, headers, arbitrary attributes and
# producer identifiers are deliberately excluded from the storage boundary.
PROJECTION = """SELECT id::text AS id, workspace_id::text AS workspace_id,
    service_id::text AS service_id, issue_id::text AS issue_id, occurred_at,
    level::text AS level, event_type='http.request.completed' AS is_request,
    CASE WHEN event_type='http.request.completed' THEN (attributes->>'http_status_code')::int END AS http_status,
    CASE WHEN event_type='http.request.completed' THEN (attributes->>'duration_ms')::float8 END AS duration_ms
    FROM events WHERE workspace_id=:wid """


def encode(rows):
    buffer = io.BytesIO()
    pq.write_table(
        pa.Table.from_pylist(rows, schema=SCHEMA), buffer, compression="zstd"
    )
    return buffer.getvalue()


def restore(data, checksum, count):
    if hashlib.sha256(data).hexdigest() != checksum:
        raise ValueError("Archive checksum mismatch")
    table = pq.ParquetFile(io.BytesIO(data)).read()
    if table.num_rows != count or table.schema != SCHEMA:
        raise ValueError("Archive shape mismatch")
    return table


class S3:
    def __init__(self, client, bucket):
        self.client = client
        self.bucket = bucket

    def upload(self, key, data):
        self.client.put_object(Bucket=self.bucket, Key=key, Body=data)
        return self.download(key)

    def download(self, key):
        with self.client.get_object(Bucket=self.bucket, Key=key)[
            "Body"
        ] as body:
            return body.read()

    def delete(self, key):
        self.client.delete_object(Bucket=self.bucket, Key=key)


async def candidates(db, wid, now):
    result = await db.execute(
        text(
            PROJECTION
            + """
        AND occurred_at<:logs AND (level NOT IN ('error','fatal')
          OR (occurred_at<:errors AND issue_id IS NOT NULL))
        ORDER BY occurred_at,id LIMIT 5000"""
        ),
        {
            "wid": wid,
            "logs": now - timedelta(days=7),
            "errors": now - timedelta(days=30),
        },
    )
    rows = [dict(r) for r in result.mappings()]
    if not rows:
        return []
    day = rows[0]["occurred_at"].astimezone(UTC).date()
    return [r for r in rows if r["occurred_at"].astimezone(UTC).date() == day]


async def expire(db, wid, key, rows, now):
    params = {
        "wid": wid,
        "key": key,
        "ids": [UUID(row["id"]) for row in rows],
        "until": now + timedelta(days=90),
    }
    locked = await db.execute(
        text(
            PROJECTION
            + """
        AND id=ANY(CAST(:ids AS uuid[])) ORDER BY occurred_at,id FOR UPDATE"""
        ),
        params,
    )
    if [dict(r) for r in locked.mappings()] != rows:
        raise RuntimeError("Archive source changed during upload")
    await db.execute(
        text("""INSERT INTO expired_event_keys
        SELECT workspace_id,idempotency_key,:until FROM events
        WHERE workspace_id=:wid AND id=ANY(CAST(:ids AS uuid[]))
        ON CONFLICT(workspace_id,idempotency_key) DO UPDATE SET expires_at=excluded.expires_at"""),
        params,
    )
    await db.execute(
        text("""INSERT INTO issue_history
        SELECT workspace_id,issue_id,(occurred_at AT TIME ZONE 'UTC')::date,count(*),
          jsonb_build_object('last_seen',max(occurred_at),'fatal',bool_or(level='fatal'))
        FROM events WHERE workspace_id=:wid AND id=ANY(CAST(:ids AS uuid[])) AND issue_id IS NOT NULL
        GROUP BY 1,2,3 ORDER BY 1,2,3
        ON CONFLICT(workspace_id,issue_id,day) DO UPDATE SET
        occurrences=issue_history.occurrences+excluded.occurrences,
        sample=jsonb_build_object('last_seen',greatest((issue_history.sample->>'last_seen')::timestamptz,
            (excluded.sample->>'last_seen')::timestamptz),'fatal',
            (issue_history.sample->>'fatal')::boolean OR (excluded.sample->>'fatal')::boolean)"""),
        params,
    )
    # Replace the retained sample only when its latest raw occurrence expires.
    # A concurrently received newer issue sample must stay intact.
    if any(r["issue_id"] for r in rows):
        await db.execute(
            text("""UPDATE issues i SET evidence=json_build_object(
            'attributes', json_build_object('level',e.level,'occurred_at',e.occurred_at))
            FROM events e WHERE i.workspace_id=:wid AND e.workspace_id=i.workspace_id
            AND i.id=e.issue_id AND e.id=ANY(CAST(:ids AS uuid[]))
            AND e.occurred_at=i.last_seen_at"""),
            params,
        )
    result = await db.execute(
        text("""UPDATE event_archives SET verified_at=now()
        WHERE workspace_id=:wid AND object_key=:key AND expired_at IS NULL AND verified_at IS NULL"""),
        params,
    )
    if result.rowcount != 1:
        raise RuntimeError("Missing pending manifest")
    await db.execute(text("SET LOCAL telemetry.expiring='yes'"))
    result = await db.execute(
        text(
            "DELETE FROM events WHERE workspace_id=:wid AND id=ANY(CAST(:ids AS uuid[]))"
        ),
        params,
    )
    if result.rowcount != len(rows):
        raise RuntimeError("Archive deletion count mismatch")
    await db.execute(text("SET LOCAL telemetry.expiring='no'"))


async def archive_batch(factory, store, wid, now: datetime, days: int = 90):
    if days < 30:
        raise ValueError("Archive lifetime must cover raw error retention")
    async with factory() as db:
        rows = await candidates(db, wid, now)
    if not rows:
        return 0
    data = await asyncio.to_thread(encode, rows)
    digest = hashlib.sha256(data).hexdigest()
    last = rows[-1]["occurred_at"].astimezone(UTC)
    key = f"events/v1/workspace={wid}/date={last.date()}/{digest}.parquet"
    async with factory.begin() as db:
        await db.execute(
            text("""INSERT INTO event_archives
            (workspace_id,object_key,checksum,row_count,byte_count,expires_at)
            VALUES (:wid,:key,:digest,:count,:size,:expires)
            ON CONFLICT(object_key) DO UPDATE SET expired_at=NULL
            WHERE event_archives.verified_at IS NULL"""),
            {
                "wid": wid,
                "key": key,
                "digest": digest,
                "count": len(rows),
                "size": len(data),
                "expires": last + timedelta(days=days),
            },
        )
    downloaded = await asyncio.to_thread(store.upload, key, data)
    await asyncio.to_thread(restore, downloaded, digest, len(rows))
    async with factory.begin() as db:
        await expire(db, wid, key, rows, now)
    return len(rows)


async def cleanup(factory, store, wid, now):
    async with factory.begin() as db:
        await db.execute(
            text("""DELETE FROM expired_event_keys WHERE ctid IN (
            SELECT ctid FROM expired_event_keys WHERE workspace_id=:wid AND expires_at<=:now LIMIT 10000)"""),
            {"wid": wid, "now": now},
        )
        keys = (
            await db.scalars(
                text("""SELECT object_key FROM event_archives
            WHERE workspace_id=:wid AND expires_at<=:now AND expired_at IS NULL
            ORDER BY expires_at LIMIT 100"""),
                {"wid": wid, "now": now},
            )
        ).all()
    for key in keys:
        await asyncio.to_thread(store.delete, key)
        async with factory.begin() as db:
            await db.execute(
                text(
                    "UPDATE event_archives SET expired_at=now() WHERE workspace_id=:wid AND object_key=:key"
                ),
                {"wid": wid, "key": key},
            )
    return len(keys)
