"""Compare consumer counters to the raw-event trigger in disposable PostgreSQL."""

import asyncio
import os
from datetime import UTC, datetime, timedelta
from time import perf_counter

from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert

import models  # noqa: F401
from core.config import settings
from core.database import async_session_factory as factory
from modules.telemetry.models.event import Event
from modules.telemetry.models.metrics import COUNTERS
from modules.telemetry.models.service import Service
from modules.telemetry.services.request_metrics import prune_keys
from modules.telemetry.worker import BATCH_SIZE, persist_batch


async def snapshot(db):
    totals = ",".join(f"sum({field})" for field in COUNTERS)
    return (
        await db.execute(
            text(f"""
        SELECT workspace_id,service_id,bucket,{totals} FROM service_metrics
        GROUP BY 1,2,3 ORDER BY 1,2,3
    """)
        )
    ).all()


async def measure(rows, raw):
    async with factory() as db:
        start = perf_counter()
        for offset in range(0, len(rows), BATCH_SIZE):
            batch = rows[offset : offset + BATCH_SIZE]
            if raw:
                await db.execute(
                    insert(Event.__table__)
                    .returning(Event.id)
                    .on_conflict_do_nothing(
                        index_elements=["workspace_id", "idempotency_key"]
                    ),
                    batch,
                )
            else:
                await persist_batch(db, batch)
        elapsed = perf_counter() - start
        sizes = []
        for table in ("events", "expired_event_keys"):
            sizes.append(
                (
                    await db.execute(
                        text(f"""
                SELECT count(*),coalesce(sum(pg_column_size(t)),0) FROM {table} t
                WHERE idempotency_key LIKE 'profile-%'
            """)
                    )
                ).one()
            )
        print(
            f"{'raw' if raw else 'worker'}: {len(rows) / elapsed:.0f} rows/s before commit, (rows, bytes) events={sizes[0]} keys={sizes[1]}"
        )
        result = await snapshot(db)
        if not raw:
            # Server failures and slow successes, no routine payloads.
            assert sizes[0][0] == sum(
                r["attributes"]["http_status_code"] == 503
                or (
                    r["attributes"]["http_status_code"] < 400
                    and r["attributes"]["duration_ms"] > 500
                )
                for r in rows
            )
            assert sizes[1][0] == len(rows) - sizes[0][0]
            # No additional counts if a producer retries with a changed level
            # (switching retention paths) or an original batch is reclaimed.
            await persist_batch(
                db,
                [
                    dict(
                        rows[0], attributes=rows[3]["attributes"], level="info"
                    ),
                    dict(rows[3], level="error"),
                    rows[4],
                ],
            )
            assert await snapshot(db) == result
            await db.execute(
                text("""
                UPDATE expired_event_keys SET expires_at=now()-interval '1 minute'
                WHERE idempotency_key='profile-3'
            """)
            )
            assert await prune_keys(db) == 1
            await persist_batch(db, [rows[3]])
            assert await snapshot(db) != result
        await db.rollback()
        return result


async def main():
    if (
        os.getenv("ISOLATED_PIPELINE_TEST") != "1"
        or settings.DB_HOST != "127.0.0.1"
    ):
        raise RuntimeError("Use infra/test-workers.sh")
    async with factory() as db:
        service = await db.scalar(select(Service))
    now = datetime.now(UTC).replace(second=0, microsecond=0)
    rows = []
    for i in range(5000):
        status = (503, 404, 302, 204)[i % 100] if i % 100 < 4 else 200
        rows.append(
            dict(
                workspace_id=service.workspace_id,
                service_id=service.id,
                occurred_at=now - timedelta(seconds=i % 3600),
                event_type="http.request.completed",
                level="error" if status == 503 else "info",
                message="Request completed",
                idempotency_key=f"profile-{i}",
                attributes=dict(
                    http_endpoint="/checkout",
                    http_method="GET",
                    http_status_code=status,
                    duration_ms=i % 502,
                ),
            )
        )
    expected = await measure(rows, True)
    assert await measure(rows, False) == expected
    print("PASS all per-minute counters match raw ingestion")


if __name__ == "__main__":
    asyncio.run(main())
