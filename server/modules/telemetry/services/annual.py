"""Calendar-year history from disjoint counter tiers and issue occurrences."""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from modules.telemetry.dashboard import dashboard_workspace_id


async def annual_report(db: AsyncSession, year: int, service_id: UUID | None):
    wid = await db.scalar(select(dashboard_workspace_id()))
    start = datetime(year, 1, 1, tzinfo=UTC)
    end = datetime(year + 1, 1, 1, tzinfo=UTC)
    # A single snapshot keeps moving raw events and archived counts disjoint.
    row = (
        (
            await db.execute(
                text("""
        WITH services_in_scope AS (
            SELECT id,name FROM services WHERE workspace_id=:wid
            AND (CAST(:sid AS uuid) IS NULL OR id=:sid)
        ), traffic AS (
            SELECT coalesce(sum(events),0)::bigint AS events,
                coalesce(sum(requests),0)::bigint AS requests,
                coalesce(sum(failures),0)::bigint AS failures,
                coalesce(sum(le_500),0)::bigint AS fast
            FROM metric_totals WHERE workspace_id=:wid
              AND service_id IN (SELECT id FROM services_in_scope)
              AND bucket>=:start AND bucket<:end
        ), occurrences AS (
            SELECT issue_id,count(*) AS n FROM events
            WHERE workspace_id=:wid AND occurred_at>=:start AND occurred_at<:end
              AND issue_id IS NOT NULL AND service_id IN (SELECT id FROM services_in_scope)
            GROUP BY issue_id
            UNION ALL
            SELECT issue_id,sum(occurrences) FROM issue_history
            WHERE workspace_id=:wid AND day>=:first_day AND day<:next_year
            GROUP BY issue_id
        ), ranked AS (
            SELECT i.id,i.title,i.status,s.name AS service,sum(o.n)::bigint AS occurrences
            FROM occurrences o JOIN issues i ON i.id=o.issue_id
            JOIN services_in_scope s ON s.id=i.service_id
            WHERE i.workspace_id=:wid GROUP BY i.id,s.name
        ), incidents_in_year AS (
            SELECT count(*) FILTER (WHERE opened_at>=:start AND opened_at<:end) AS opened,
                count(*) FILTER (WHERE resolved_at>=:start AND resolved_at<:end) AS recovered
            FROM incidents WHERE workspace_id=:wid AND service_id IN (SELECT id FROM services_in_scope)
        )
        SELECT traffic.*,incidents_in_year.*,
            (SELECT count(*) FROM ranked) AS issue_count,
            (SELECT coalesce(sum(occurrences),0)::bigint FROM ranked) AS occurrences,
            (SELECT coalesce(json_agg(top_issues ORDER BY occurrences DESC,id),'[]')
             FROM (SELECT * FROM ranked ORDER BY occurrences DESC,id LIMIT 10) top_issues) AS issues
        FROM traffic CROSS JOIN incidents_in_year
    """),
                {
                    "wid": wid,
                    "sid": service_id,
                    "start": start,
                    "end": end,
                    "first_day": start.date(),
                    "next_year": end.date(),
                },
            )
        )
        .mappings()
        .one()
    )
    n = row["requests"]
    return {
        "year": year,
        **row,
        "success_percent": 100 * (n - row["failures"]) / n if n else None,
        "latency_percent": 100 * row["fast"] / n if n else None,
    }
