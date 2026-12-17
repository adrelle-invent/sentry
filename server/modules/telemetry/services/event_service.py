import uuid
from datetime import UTC, datetime
from uuid import UUID

from redis import RedisError
from sqlalchemy import func, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from core.cache import CacheDep
from core.database import SessionDep
from core.exceptions import AppError
from modules.telemetry.dashboard import dashboard_workspace_id
from modules.telemetry.exceptions import EventNotFoundError
from modules.telemetry.models.event import Event
from modules.telemetry.schemas.event import (
    EventBatchCreate,
    EventCreate,
    EventFilterParams,
)


class EventService:
    def __init__(self, cache: CacheDep) -> None:
        self.cache = cache

    async def get_events(
        self, db: AsyncSession, filters: EventFilterParams
    ) -> dict:
        where = [Event.workspace_id == dashboard_workspace_id()]
        if filters.service_id:
            where.append(Event.service_id == filters.service_id)
        if filters.level:
            where.append(Event.level == filters.level)
        query = (
            select(Event)
            .where(*where)
            .order_by(Event.occurred_at.desc(), Event.id.desc())
        )
        size = filters.size
        if filters.cursor is not None:
            if filters.page != 1:
                raise AppError(
                    "Use a cursor or a page number", 422, "INVALID_CURSOR"
                )
            if filters.cursor != "start":
                try:
                    stamp, key = filters.cursor.split("|")
                    before = datetime.fromisoformat(stamp)
                    if before.tzinfo is None:
                        raise ValueError
                    position = (before.astimezone(UTC), UUID(key))
                except (ValueError, OverflowError) as exc:
                    raise AppError(
                        "Invalid event cursor", 422, "INVALID_CURSOR"
                    ) from exc
                query = query.where(
                    tuple_(Event.occurred_at, Event.id) < position
                )
            rows = (await db.scalars(query.limit(size + 1))).all()
            cursor = None
            if len(rows) > size:
                last = rows[size - 1]
                cursor = f"{last.occurred_at.isoformat()}|{last.id}"
            return {"items": rows[:size], "next_cursor": cursor}

        # Older API clients request numbered pages with an exact count.
        result = await db.execute(
            query.offset((filters.page - 1) * size).limit(size)
        )
        count = await db.execute(
            select(func.count()).select_from(Event).where(*where)
        )
        return {
            "items": result.scalars().all(),
            "page": filters.page,
            "size": size,
            "total": count.scalar_one(),
        }

    async def get_event(self, db: SessionDep, event_id: UUID) -> Event:
        event = await db.scalar(
            select(Event).where(
                Event.id == event_id,
                Event.workspace_id == dashboard_workspace_id(),
            )
        )
        if event is None:
            raise EventNotFoundError(f"Event with id {event_id} not found")
        return event

    @staticmethod
    def payload(event: EventCreate) -> dict:
        data = event.model_dump(mode="json", exclude={"issue_id"})
        data["idempotency_key"] = (
            event.idempotency_key or f"event:{uuid.uuid4()}"
        )
        return data

    async def create_event(
        self, event_data: EventCreate, source: str = "internal"
    ) -> dict:
        try:
            stream_id = await self.cache.xadd(
                "events", self.payload(event_data), source
            )
        except (RedisError, OSError) as exc:
            raise queue_unavailable() from exc
        if not stream_id:
            raise queue_unavailable()
        return {"status": "success", "queue_id": stream_id}

    async def create_events_batch(
        self, batch_data: EventBatchCreate, source: str = "internal"
    ) -> dict:
        payloads = [self.payload(event) for event in batch_data.events]
        try:
            queue_ids = await self.cache.xadd_batch("events", payloads, source)
        except (RedisError, OSError) as exc:
            raise queue_unavailable() from exc
        if (
            not queue_ids
            or len(queue_ids) != len(payloads)
            or not all(queue_ids)
        ):
            raise queue_unavailable()
        return {
            "status": "success",
            "accepted_count": len(queue_ids),
            "queue_ids": queue_ids,
        }


def queue_unavailable():
    return AppError(
        "Event queue unavailable. Retry with the same idempotency keys.",
        503,
        "QUEUE_UNAVAILABLE",
    )
