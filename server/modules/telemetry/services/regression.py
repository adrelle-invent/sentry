"""Check only resolved issues touched by this grouping batch."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import DateTime, Uuid, column, func, select, values
from sqlalchemy.ext.asyncio import AsyncSession

from modules.telemetry.models.event import Event
from modules.telemetry.models.issue import Issue
from modules.telemetry.services.lifecycle import record

WINDOW = timedelta(minutes=10)
THRESHOLD = 5


async def reopen_regressions(
    db: AsyncSession, candidates: list[tuple[Issue, datetime, datetime]]
) -> set[UUID]:
    if not candidates:
        return set()

    # The grouping worker already holds the issue locks. Include newly linked
    # rows and both sides of a late arrival, without scanning old resolutions.
    await db.flush()
    bounds = values(
        column("workspace_id", Uuid),
        column("issue_id", Uuid),
        column("resolved_at", DateTime(timezone=True)),
        column("start_at", DateTime(timezone=True)),
        column("end_at", DateTime(timezone=True)),
        name="bounds",
    ).data(
        [
            (
                issue.workspace_id,
                issue.id,
                issue.resolved_at,
                first - WINDOW,
                last + WINDOW,
            )
            for issue, first, last in candidates
        ]
    )
    earlier = func.lag(
        Event.occurred_at, THRESHOLD - 1, type_=DateTime(timezone=True)
    ).over(partition_by=Event.issue_id, order_by=Event.occurred_at)
    spans = (
        select(Event.issue_id, Event.occurred_at, earlier.label("first_at"))
        .join(bounds, Event.issue_id == bounds.c.issue_id)
        .where(
            Event.workspace_id == bounds.c.workspace_id,
            Event.occurred_at > bounds.c.resolved_at,
            Event.occurred_at.between(bounds.c.start_at, bounds.c.end_at),
        )
        .subquery()
    )
    matches = set(
        await db.scalars(
            select(spans.c.issue_id)
            .distinct()
            .where(spans.c.occurred_at - spans.c.first_at <= WINDOW)
        )
    )
    for issue, _, _ in candidates:
        if issue.id in matches:
            record(
                db,
                issue,
                "regression",
                datetime.now(UTC),
                note="Five occurrences within ten minutes after resolution.",
            )
    return matches
