"""Move bounded sets of counter deltas without double counting late data."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import text

from modules.telemetry.models.metrics import COUNTERS


async def compact(db, workspace_id, now: datetime, *, daily=False):
    source, target, unit, days = (
        ("metrics_hour", "metrics_day", "day", 90)
        if daily
        else ("service_metrics", "metrics_hour", "hour", 7)
    )
    cutoff = (now.astimezone(UTC) - timedelta(days=days)).replace(
        minute=0, second=0, microsecond=0
    )
    if daily:
        cutoff = cutoff.replace(hour=0)
    fields = ", ".join(COUNTERS)
    totals = ", ".join(f"sum({k}) AS {k}" for k in COUNTERS)
    updates = ", ".join(f"{k}={target}.{k}+excluded.{k}" for k in COUNTERS)
    detail = "" if daily else ",minutes"
    fragments = (
        ""
        if daily
        else ",jsonb_agg(to_jsonb(deltas)-'service_id'-'workspace_id')"
    )
    if not daily:
        updates += ",minutes=metrics_hour.minutes || excluded.minutes"
    # A concurrent insert waiting on a moved row creates a new delta.
    result = await db.execute(
        text(f"""
        WITH batch AS (
            SELECT ctid FROM {source} WHERE workspace_id=:wid AND bucket<:cutoff
            ORDER BY bucket,service_id LIMIT 4096 FOR UPDATE SKIP LOCKED
        ), moved AS (
            DELETE FROM {source} USING batch WHERE {source}.ctid=batch.ctid RETURNING {source}.*
        ), deltas AS (
            SELECT workspace_id,service_id,bucket,{totals}
            FROM moved GROUP BY 1,2,3
        )
        INSERT INTO {target}(workspace_id,service_id,bucket,{fields}{detail})
        SELECT workspace_id,service_id,date_trunc('{unit}',bucket,'UTC'),{totals}{fragments}
        FROM deltas GROUP BY 1,2,3 ORDER BY 1,2,3
        ON CONFLICT (workspace_id,bucket,service_id) DO UPDATE SET {updates}
    """),
        {"wid": workspace_id, "cutoff": cutoff},
    )
    return result.rowcount
