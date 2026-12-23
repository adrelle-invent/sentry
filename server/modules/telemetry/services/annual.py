"""UTC date-range history from disjoint counter tiers and issue occurrences."""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from modules.telemetry.dashboard import dashboard_workspace_id


async def annual_report(db: AsyncSession, year: int, service_id: UUID | None):
    start = datetime(year, 1, 1, tzinfo=UTC)
    end = datetime(year + 1, 1, 1, tzinfo=UTC)
    return {"year": year, **await history_report(db, start, end, service_id)}


async def history_report(db, start, end, service_id):
    wid = await db.scalar(select(dashboard_workspace_id()))
    # Compare equal windows only when both fit within a year of retained counters.
    span = end - start
    prior = start - span if span.days <= 182 and start.year > 1 else start
    # A single snapshot keeps moving raw events and archived counts disjoint.
    row = (
        (
            await db.execute(
                text("""
        WITH services_in_scope AS (
            SELECT id,name FROM services WHERE workspace_id=:wid
            AND (CAST(:sid AS uuid) IS NULL OR id=:sid)
        ), daily AS (
            SELECT (bucket AT TIME ZONE 'UTC')::date AS day,
                sum(events)::bigint AS events, sum(requests)::bigint AS requests,
                sum(failures)::bigint AS failures, sum(le_500)::bigint AS fast
            FROM metric_totals WHERE workspace_id=:wid
              AND service_id IN (SELECT id FROM services_in_scope)
              AND bucket>=:start AND bucket<:end
            GROUP BY 1
        ), traffic AS (
            SELECT coalesce(sum(events),0)::bigint AS events,
                coalesce(sum(requests),0)::bigint AS requests,
                coalesce(sum(failures),0)::bigint AS failures,
                coalesce(sum(fast),0)::bigint AS fast,
                coalesce(json_agg(daily ORDER BY day),'[]') AS daily
            FROM daily
        ), previous AS (
            SELECT sum(requests)::bigint AS requests, sum(failures)::bigint AS failures,
                   sum(le_500)::bigint AS fast
            FROM metric_totals WHERE workspace_id=:wid
              AND service_id IN (SELECT id FROM services_in_scope)
              AND bucket>=:prior AND bucket<:start
        ), occurrences AS (
            SELECT issue_id,count(*) AS n FROM events
            WHERE workspace_id=:wid AND occurred_at>=:start AND occurred_at<:end
              AND issue_id IS NOT NULL AND service_id IN (SELECT id FROM services_in_scope)
            GROUP BY issue_id
            UNION ALL
            SELECT issue_id,sum(occurrences) FROM issue_history
            WHERE workspace_id=:wid AND day>=:first_day AND day<:end_day
            GROUP BY issue_id
        ), ranked AS (
            SELECT i.id,i.service_id,i.title,i.status,s.name AS service,sum(o.n)::bigint AS occurrences
            FROM occurrences o JOIN issues i ON i.id=o.issue_id
            JOIN services_in_scope s ON s.id=i.service_id
            WHERE i.workspace_id=:wid GROUP BY i.id,s.name
        ), recent AS (
            SELECT i.id, i.service_id, s.name AS service, i.objective, i.severity,
                i.opened_at, i.resolved_at
            FROM incidents i JOIN services_in_scope s ON s.id=i.service_id
            WHERE i.workspace_id=:wid AND (
                (i.opened_at>=:start AND i.opened_at<:end)
                OR (i.resolved_at>=:start AND i.resolved_at<:end))
            ORDER BY greatest(i.opened_at, CASE WHEN i.resolved_at<:end THEN i.resolved_at END) DESC, i.id
            LIMIT 10
        ), transitions AS (
            SELECT count(*) FILTER (WHERE opened_at>=:start AND opened_at<:end) AS opened,
                count(*) FILTER (WHERE resolved_at>=:start AND resolved_at<:end) AS recovered
            FROM incidents WHERE workspace_id=:wid AND service_id IN (SELECT id FROM services_in_scope)
        )
        SELECT traffic.*,transitions.*,
            (SELECT row_to_json(previous) FROM previous WHERE requests>0) AS previous,
            (SELECT coalesce(json_agg(recent),'[]') FROM recent) AS incidents,
            (SELECT count(*) FROM ranked) AS issue_count,
            (SELECT coalesce(sum(occurrences),0)::bigint FROM ranked) AS occurrences,
            (SELECT coalesce(json_agg(top_issues ORDER BY occurrences DESC,id),'[]')
             FROM (SELECT * FROM ranked ORDER BY occurrences DESC,id LIMIT 10) top_issues) AS issues
        FROM traffic CROSS JOIN transitions
    """),
                {
                    "wid": wid,
                    "sid": service_id,
                    "prior": prior,
                    "start": start,
                    "end": end,
                    "first_day": start.date(),
                    "end_day": end.date(),
                },
            )
        )
        .mappings()
        .one()
    )
    n = row["requests"]
    return {
        **row,
        "success_percent": 100 * (n - row["failures"]) / n if n else None,
        "latency_percent": 100 * row["fast"] / n if n else None,
    }
