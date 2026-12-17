import asyncio
import json
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select

from common.pagination import PaginationParams, build_pagination_meta
from core.config import settings
from core.database import SessionDep, TxSessionDep
from core.rate_limiter import limiter
from modules.telemetry.audit import AuditFilters, audit_item, issue_query
from modules.telemetry.dashboard import dashboard_workspace_id
from modules.telemetry.enums import ServiceEnvironment
from modules.telemetry.models.event import Event
from modules.telemetry.models.issue import Issue
from modules.telemetry.models.metrics import metric_totals, service_metrics
from modules.telemetry.models.outbox import OutboxEvent
from modules.telemetry.models.service import Service
from modules.telemetry.schemas.event import (
    EventBatchCreate,
    EventBatchResponse,
    EventCreate,
    EventFilterParams,
    EventResponse,
    PaginatedEventsResponse,
)
from modules.telemetry.services import lifecycle
from modules.telemetry.services.annual import annual_report
from modules.telemetry.services.embeddings import related_fixes
from modules.telemetry.services.event_service import EventService
from modules.telemetry.services.metrics import Period, report, window
from modules.tenancy.deps import ProducerDep
from modules.users.auth import current_user, require_admin
from modules.users.models import User

router = APIRouter(prefix="/events")
ingest_router = APIRouter(prefix="/events")

EventServiceDep = Annotated[EventService, Depends()]


@router.get("", response_model=PaginatedEventsResponse[EventResponse])
async def index(
    request: Request,
    db: SessionDep,
    event_service: EventServiceDep,
    pagination: Annotated[PaginationParams, Query()],
    filters: Annotated[EventFilterParams, Query()],
):
    result = await event_service.get_events(
        db=db, pagination=pagination, filters=filters
    )

    meta = build_pagination_meta(
        page=result["page"],
        size=result["size"],
        total=result["total"],
        url=request.url,
    )

    return {**result, **meta}


def reliability(total: int, errors: int):
    rate = (total - errors) * 100 / total if total else None
    return {
        "total": total,
        "errors": errors,
        "percent": rate,
        "target": settings.ERROR_FREE_TARGET,
        "meets_target": rate >= settings.ERROR_FREE_TARGET
        if rate is not None
        else None,
    }


@router.get("/reliability")
async def get_reliability(db: SessionDep):
    start, end, _, _ = window("24h", datetime.now(UTC))
    m = service_metrics.c
    result = await db.execute(
        select(
            func.sum(m.events), func.sum(m.error_count + m.fatal_count)
        ).where(
            m.workspace_id == dashboard_workspace_id(),
            m.bucket >= start,
            m.bucket < end,
        )
    )
    total, errors = result.one()
    return reliability(int(total or 0), int(errors or 0))


@router.get("/stats")
async def get_event_stats(db: SessionDep):
    m = metric_totals.c
    levels = ("debug", "info", "warn", "error", "fatal")
    services = await db.execute(
        select(
            Service.slug,
            Service.environment,
            *(func.sum(m[level + "_count"]) for level in levels),
        )
        .join_from(Service, metric_totals, m.service_id == Service.id)
        .where(
            m.workspace_id == dashboard_workspace_id(),
            Service.workspace_id == m.workspace_id,
        )
        .group_by(Service.slug, Service.environment)
    )
    by_service = {}
    by_environment = {}
    by_level = {}
    errors_by_service = {}
    for slug, environment, *counts in services.all():
        total = int(sum(counts))
        if total == 0:
            continue
        by_service[slug] = total
        by_environment[environment] = by_environment.get(environment, 0) + total
        for level, count in zip(levels, counts, strict=True):
            by_level[level] = by_level.get(level, 0) + int(count)
        errors_by_service[slug] = int(counts[3] + counts[4])
    total = sum(by_level.values())
    return {
        "total_count": total,
        "by_level": by_level,
        "by_service": by_service,
        "by_environment": by_environment,
        "errors_by_service": errors_by_service,
        "error_rate": round(sum(errors_by_service.values()) * 100 / total, 2)
        if total
        else 0,
        "reliability": await get_reliability(db),
    }


@router.get("/trends")
async def get_event_trends(
    db: SessionDep,
    period: Period = "24h",
    service_id: UUID | None = None,
    environment: ServiceEnvironment | None = None,
):
    return (await report(db, period, service_id, environment))["trend"]


@router.get("/alerts")
async def get_event_alerts(db: SessionDep):
    # During a rolling upgrade the API may start before the schema migration.
    if not await db.scalar(select(func.to_regclass("outbox_events"))):
        raise HTTPException(
            503, "Alert history is awaiting the outbox migration"
        )
    jobs = await db.scalars(
        select(OutboxEvent)
        .where(
            OutboxEvent.workspace_id == dashboard_workspace_id(),
            OutboxEvent.event_type == "issue.alert",
        )
        .order_by(OutboxEvent.created_at.desc())
        .limit(50)
    )
    return [
        {
            "id": job.id,
            "service": job.payload["service_id"],
            "title": job.payload["title"],
            "description": f"Issue #{job.payload['issue_number']} · {job.payload['occurrence_count']} occurrences · {job.attempts} delivery attempts",
            "severity": "CRITICAL"
            if job.payload["severity"] == "critical"
            else "WARNING",
            "timestamp": job.created_at,
            "status": job.status,
        }
        for job in jobs
    ]


@router.get("/reports/annual")
async def annual(
    db: SessionDep,
    year: int = Query(ge=1, le=9998),
    service_id: UUID | None = None,
):
    return await annual_report(db, year, service_id)


@router.get("/reports")
async def get_event_reports(
    db: SessionDep,
    period: Period = "30d",
    service_id: UUID | None = None,
    environment: ServiceEnvironment | None = None,
):
    return await report(db, period, service_id, environment)


@router.get("/issues")
async def get_event_issues(db: SessionDep):
    result = await db.execute(
        select(Issue, Service.slug, Service.environment)
        .join(Service, Service.id == Issue.service_id)
        .where(
            Issue.workspace_id == dashboard_workspace_id(),
            Service.workspace_id == Issue.workspace_id,
        )
        .order_by(Issue.last_seen_at.desc())
        .limit(50)
    )
    return [
        {
            "id": issue.id,
            "service": slug,
            "environment": environment,
            "level": "CRITICAL" if issue.severity == "critical" else "ERROR",
            "message": issue.title,
            "count": issue.occurrence_count,
            "first_seen": issue.first_seen_at,
            "last_seen": issue.last_seen_at,
            "status": issue.status,
        }
        for issue, slug, environment in result.all()
    ]


@router.get("/stream")
async def stream_events(request: Request):
    """Server-Sent Events endpoint for live log streaming."""

    async def event_generator():
        yield 'event: connected\ndata: {"status": "streaming"}\n\n'
        while not await request.is_disconnected():
            await asyncio.sleep(15)
            yield f"event: heartbeat\ndata: {json.dumps({'status': 'ok'})}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
        },
    )


@router.get("/{event_id}", response_model=EventResponse)
async def show(
    request: Request,
    db: SessionDep,
    event_service: EventServiceDep,
    event_id: UUID,
):
    return await event_service.get_event(db=db, event_id=event_id)


@router.delete("/{event_id}", dependencies=[Depends(require_admin)])
async def destroy(db: TxSessionDep, event_id: UUID):
    res = await db.execute(
        select(Event).where(
            Event.id == event_id, Event.workspace_id == dashboard_workspace_id()
        )
    )
    ev = res.scalar_one_or_none()
    if ev is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Event not found",
        )
    await db.delete(ev)
    return {"status": "deleted"}


@ingest_router.post("", status_code=status.HTTP_202_ACCEPTED)
@limiter.exempt  # Rate limited atomically with enqueue.
async def store(
    request: Request,
    event_service: EventServiceDep,
    event: EventCreate,
    producer: ProducerDep,
):
    producer.require_access((event,))
    return await event_service.create_event(
        event_data=event,
        source=request.client.host if request.client else "unknown",
    )


@ingest_router.post(
    "/batch",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=EventBatchResponse,
)
@limiter.exempt
async def store_batch(
    request: Request,
    event_service: EventServiceDep,
    batch: EventBatchCreate,
    producer: ProducerDep,
):
    producer.require_access(batch.events)
    return await event_service.create_events_batch(
        batch_data=batch,
        source=request.client.host if request.client else "unknown",
    )


issues_router = APIRouter(prefix="/issues")


class IssueSearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=500)
    limit: int = Field(default=20, ge=1, le=100)


@issues_router.get("")
async def list_issues(
    db: SessionDep,
    id: str | None = None,
    severity: str | None = None,
    category: str | None = None,
    endpoint: str | None = None,
    status: Literal["open", "resolved"] | None = None,
    limit: int = Query(default=20, ge=1, le=100),
):
    filters = AuditFilters(
        status=status,
        id=id,
        severity=severity,
        category=category,
        endpoint=endpoint,
    )
    result = await db.execute(issue_query(filters).limit(limit))
    return {"items": [audit_item(issue) for issue in result.scalars().all()]}


@issues_router.post("/search")
async def search_issues(
    db: SessionDep,
    body: IssueSearchRequest,
):
    pattern = f"%{body.query}%"
    result = await db.execute(
        issue_query(AuditFilters())
        .where(
            or_(
                Issue.title.ilike(pattern),
                Issue.root_cause.ilike(pattern),
                Issue.endpoint.ilike(pattern),
            )
        )
        .limit(body.limit)
    )
    return {
        "items": [audit_item(issue) for issue in result.scalars().all()],
        "query": body.query,
    }


@issues_router.get("/{issue_id}/activity")
async def issue_history(
    issue_id: UUID,
    db: TxSessionDep,
    user: Annotated[User, Depends(current_user)],
    before: int | None = Query(default=None, ge=1),
):
    issue = await lifecycle.get_issue(db, user, issue_id)
    return await lifecycle.history(db, user, issue, before)


@issues_router.post("/{issue_id}/activity")
async def change_issue(
    issue_id: UUID,
    body: lifecycle.Change,
    db: TxSessionDep,
    actor: Annotated[User, Depends(require_admin)],
):
    issue = await lifecycle.change_status(db, actor, issue_id, body)
    return await lifecycle.history(db, actor, issue)


@issues_router.get("/{issue_id}/related-fixes")
async def issue_fixes(
    issue_id: UUID,
    db: TxSessionDep,
    user: Annotated[User, Depends(current_user)],
):
    issue = await lifecycle.get_issue(db, user, issue_id, with_embedding=True)
    return await related_fixes(db, issue)
