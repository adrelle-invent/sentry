import uuid
from uuid import UUID

from redis import RedisError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.selectable import Select

from common.pagination import PaginationParams
from core.cache import CacheDep
from core.config import settings
from core.database import SessionDep
from core.exceptions import AppError
from core.logger import get_logger
from modules.telemetry.dashboard import dashboard_workspace_id
from modules.telemetry.exceptions import EventNotFoundError
from modules.telemetry.models.event import Event
from modules.telemetry.schemas.event import (
    EventBatchCreate,
    EventCreate,
    EventFilterParams,
)

logger = get_logger(__name__)


class EventService:
    def __init__(self, cache: CacheDep) -> None:
        self.cache = cache

    async def get_events(
        self,
        db: AsyncSession,
        filters: EventFilterParams,
        pagination: PaginationParams,
    ) -> dict:
        async def _fetch_from_db():
            offset = (pagination.page - 1) * pagination.size

            query: Select[tuple[Event]] = (
                select(Event)
                .where(Event.workspace_id == dashboard_workspace_id())
                .order_by(Event.occurred_at.desc(), Event.id.desc())
                .offset(offset)
                .limit(pagination.size)
            )

            count_query = (
                select(func.count())
                .select_from(Event)
                .where(Event.workspace_id == dashboard_workspace_id())
            )

            if filters.service_id:
                query = query.where(Event.service_id == filters.service_id)
                count_query = count_query.where(
                    Event.service_id == filters.service_id
                )

            if filters.level:
                query = query.where(Event.level == filters.level)
                count_query = count_query.where(Event.level == filters.level)

            result = await db.execute(query)

            total_result = await db.execute(count_query)
            total = total_result.scalar_one()

            return {
                "items": result.scalars().all(),
                "page": pagination.page,
                "size": pagination.size,
                "total": total,
            }

        return await self.cache.get_or_set_with_lock(
            f"events:v2:{settings.DASHBOARD_WORKSPACE_SLUG}:service::{filters.service_id}:level:{filters.level}:size:{pagination.size}:page:{pagination.page}",
            _fetch_from_db,
        )

    async def get_event(self, db: SessionDep, event_id: UUID) -> Event:
        not_found_key = (
            f"events:not_found:{settings.DASHBOARD_WORKSPACE_SLUG}:{event_id}"
        )

        if await self.cache.has(not_found_key):
            raise EventNotFoundError(f"Event with id {event_id} not found")

        async def _fetch_from_db() -> Event:
            result = await db.execute(
                select(Event).where(
                    Event.id == event_id,
                    Event.workspace_id == dashboard_workspace_id(),
                )
            )
            event = result.scalar_one_or_none()

            if not event:
                await self.cache.set(not_found_key, "1", expire_seconds=30)
                raise EventNotFoundError(f"Event with id {event_id} not found")

            return event

        return await self.cache.get_or_set_with_lock(
            f"event:v2:{settings.DASHBOARD_WORKSPACE_SLUG}:{event_id}",
            _fetch_from_db,
            expire_seconds=60,
        )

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
