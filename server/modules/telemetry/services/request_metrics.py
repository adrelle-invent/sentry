"""Count routine completions without retaining their payloads."""

from sqlalchemy import text

from modules.telemetry.models.metrics import LATENCY_BOUNDS


def metrics_only(row):
    if row.get("event_type") != "http.request.completed" or row["level"] in (
        "error",
        "fatal",
    ):
        return False
    attrs = row["attributes"]
    status = attrs["http_status_code"]
    return status < 500 and (status >= 400 or attrs["duration_ms"] <= 500)


# One key can be submitted with different payloads, including across retention
# paths. Serialize those workers in key order before taking a fresh DB snapshot.
async def lock_keys(db, keys):
    await db.execute(
        text("""
        SELECT pg_advisory_xact_lock(lock_id) FROM (
            SELECT DISTINCT hashtextextended(k, 0) AS lock_id
            FROM unnest(CAST(:keys AS text[])) AS t(k) ORDER BY lock_id
        ) ordered_keys
    """).bindparams(keys=[f"event:{wid}:{key}" for wid, key in keys])
    )


# Retained rows use the existing trigger. Only newly claimed, non-retained
# completions contribute here. All eligible samples on this path are successes.
_COUNTS = {
    "events": "true",
    **{
        level + "_count": f"level='{level}'"
        for level in ("debug", "info", "warn")
    },
    "requests": "status < 400",
    "client_errors": "status >= 400",
    **{
        f"le_{ms}": f"status < 400 AND duration <= {ms}"
        for ms in LATENCY_BOUNDS
    },
}
_AGGREGATE = text(f"""
    WITH samples AS MATERIALIZED (
        SELECT workspace_id, service_id, idempotency_key,
            date_trunc('minute', occurred_at, 'UTC') AS bucket, level, status, duration
        FROM unnest(CAST(:workspaces AS uuid[]), CAST(:services AS uuid[]),
            CAST(:keys AS text[]), CAST(:times AS timestamptz[]),
            CAST(:levels AS text[]), CAST(:statuses AS int[]), CAST(:durations AS float8[]))
        AS t(workspace_id, service_id, idempotency_key, occurred_at, level, status, duration)
    ), claimed AS (
        INSERT INTO expired_event_keys(workspace_id,idempotency_key,expires_at)
        SELECT workspace_id,idempotency_key,now()+interval '90 days'
        FROM samples s WHERE NOT EXISTS (
            SELECT FROM events e WHERE e.workspace_id=s.workspace_id
                AND e.idempotency_key=s.idempotency_key
        )
        ORDER BY workspace_id,idempotency_key
        ON CONFLICT(workspace_id,idempotency_key) DO UPDATE
            SET expires_at=excluded.expires_at WHERE expired_event_keys.expires_at<=now()
        RETURNING workspace_id,idempotency_key
    )
    INSERT INTO service_metrics(workspace_id,service_id,bucket,metric_slot,{",".join(_COUNTS)})
    SELECT workspace_id,service_id,bucket,mod(pg_backend_pid(),8),
        {",".join(f"count(*) FILTER (WHERE {condition})" for condition in _COUNTS.values())}
    FROM samples JOIN claimed USING(workspace_id,idempotency_key)
    GROUP BY 1,2,3 ORDER BY 1,2,3
    ON CONFLICT(workspace_id,service_id,bucket,metric_slot) DO UPDATE SET
        {",".join(f"{k}=service_metrics.{k}+excluded.{k}" for k in _COUNTS)}
""")


async def aggregate_requests(db, rows):
    await db.execute(
        _AGGREGATE,
        {
            "workspaces": [r["workspace_id"] for r in rows],
            "services": [r["service_id"] for r in rows],
            "keys": [r["idempotency_key"] for r in rows],
            "times": [r["occurred_at"] for r in rows],
            "levels": [r["level"] for r in rows],
            "statuses": [r["attributes"]["http_status_code"] for r in rows],
            "durations": [r["attributes"]["duration_ms"] for r in rows],
        },
    )


async def prune_keys(db):
    # The history worker is optional. Reclaim expired keys even without S3.
    result = await db.execute(
        text("""
        DELETE FROM expired_event_keys WHERE ctid IN (
            SELECT ctid FROM expired_event_keys WHERE expires_at<=now()
            ORDER BY expires_at LIMIT 10000 FOR UPDATE SKIP LOCKED
        )
    """)
    )
    return result.rowcount
