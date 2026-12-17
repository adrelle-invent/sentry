"""Dependency readiness and authenticated pipeline diagnostics."""

import asyncio
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from redis import RedisError
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError

from core.cache import CacheDep, queue_ready, stream_state
from core.config import settings
from core.database import SessionDep
from core.rate_limiter import limiter
from modules.telemetry.dashboard import dashboard_workspace_id
from modules.telemetry.enums import EventLevel
from modules.telemetry.heartbeat import worker_status
from modules.telemetry.models.event import Event
from modules.telemetry.models.incident import Evaluation
from modules.telemetry.models.outbox import OutboxEvent, OutboxStatus
from modules.users.auth import require_admin

router = APIRouter()


@router.get("/readyz")
@limiter.exempt
async def readiness(request: Request, db: SessionDep, cache: CacheDep):
    try:
        async with asyncio.timeout(3):
            await db.scalar(select(1))
            if not await queue_ready(cache.client):
                raise HTTPException(503, "Event queue full")
    except (RedisError, SQLAlchemyError, OSError, TimeoutError) as exc:
        raise HTTPException(503, "Dependency unavailable") from exc
    return {"status": "ready"}


@router.get("/api/v1/pipeline", dependencies=[Depends(require_admin)])
async def pipeline(db: SessionDep, cache: CacheDep):
    """Stream load is global. Database ages and job counts are workspace scoped."""
    try:
        depth, oldest_ms = await stream_state(cache.client)
        workers = await worker_status(cache.client)
    except (RedisError, OSError) as exc:
        raise HTTPException(503, "Queue unavailable") from exc
    wid = dashboard_workspace_id()
    oldest_error = await db.scalar(
        select(Event.created_at)
        .where(
            Event.workspace_id == wid,
            Event.issue_id.is_(None),
            Event.level.in_([EventLevel.error, EventLevel.fatal]),
        )
        .order_by(Event.created_at, Event.id)
        .limit(1)
    )
    evaluated = await db.scalar(
        select(Evaluation.evaluated_at).where(Evaluation.workspace_id == wid)
    )
    jobs = await db.execute(
        select(
            OutboxEvent.status, func.count(), func.min(OutboxEvent.available_at)
        )
        .where(
            OutboxEvent.workspace_id == wid,
            OutboxEvent.status.in_(
                [
                    OutboxStatus.pending,
                    OutboxStatus.processing,
                    OutboxStatus.failed,
                ]
            ),
        )
        .group_by(OutboxEvent.status)
    )
    now = datetime.now(UTC)

    def age(stamp):
        return max(0, int((now - stamp).total_seconds())) if stamp else None

    return {
        "workers": workers,
        "global_stream_depth": depth,
        "global_stream_capacity": settings.EVENT_STREAM_CAPACITY,
        "oldest_queued_seconds": age(
            datetime.fromtimestamp(oldest_ms / 1000, UTC)
        )
        if oldest_ms is not None
        else None,
        "oldest_unaudited_error_seconds": age(oldest_error),
        "last_evaluation_seconds_ago": age(evaluated),
        "outbox": {
            state.value: {
                "count": count,
                "overdue_seconds": age(first)
                if state != OutboxStatus.failed
                else None,
            }
            for state, count, first in jobs
        },
    }
