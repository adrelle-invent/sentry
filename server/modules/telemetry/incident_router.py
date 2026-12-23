from datetime import timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Query
from sqlalchemy import case, func, select

from core.database import SessionDep
from modules.telemetry.dashboard import dashboard_workspace_id
from modules.telemetry.enums import ServiceStatus
from modules.telemetry.models.event import Event
from modules.telemetry.models.incident import Incident
from modules.telemetry.models.issue import Issue
from modules.telemetry.models.service import Service
from modules.telemetry.services.incidents import HEALTHY_CHECKS

incidents_router = APIRouter()


async def opening_issues(db, incident_ids):
    """Rank issues attached to bad requests in each opening five-minute window."""
    if not incident_ids:
        return {}
    # Guard casts because ordinary logs may contain arbitrary attribute values.
    http = Event.event_type == "http.request.completed"
    code = case((http, Event.attributes["http_status_code"].as_integer()))
    duration = case((http, Event.attributes["duration_ms"].as_float()))
    failed = code >= 500
    slow = ((code < 400) | failed) & (duration > 500)
    count = func.count()
    ranked = (
        select(
            Incident.id.label("incident_id"),
            Issue.id.label("issue_id"),
            Issue.title,
            count.label("requests"),
            func.row_number()
            .over(partition_by=Incident.id, order_by=(count.desc(), Issue.id))
            .label("rank"),
        )
        .select_from(Incident)
        .join(Event, Event.service_id == Incident.service_id)
        .join(Issue, Issue.id == Event.issue_id)
        .where(
            Incident.workspace_id == dashboard_workspace_id(),
            Incident.id.in_(incident_ids),
            Event.workspace_id == Incident.workspace_id,
            Issue.workspace_id == Incident.workspace_id,
            Issue.service_id == Incident.service_id,
            Event.issue_id.is_not(None),
            http,
            Event.occurred_at >= Incident.opened_at - timedelta(minutes=5),
            Event.occurred_at < Incident.opened_at,
            ((Incident.objective == "success") & failed)
            | ((Incident.objective == "latency") & slow),
        )
        .group_by(Incident.id, Issue.id, Issue.title)
        .subquery()
    )
    rows = await db.execute(
        select(ranked).where(ranked.c.rank <= 3).order_by(ranked.c.rank)
    )
    matches = {}
    for row in rows:
        matches.setdefault(row.incident_id, []).append(
            {"id": row.issue_id, "title": row.title, "requests": row.requests}
        )
    return matches


@incidents_router.get("/incidents")
async def list_incidents(
    db: SessionDep,
    status: Literal["active", "paused", "resolved"] = "active",
    service_id: UUID | None = None,
    incident_id: UUID | None = None,
    offset: int = Query(0, ge=0),
):
    query = (
        select(Incident, Service.name, Service.environment, Service.status)
        .join(Service, Service.id == Incident.service_id)
        .where(
            Incident.workspace_id == dashboard_workspace_id(),
            Service.workspace_id == Incident.workspace_id,
        )
    )
    if service_id:
        query = query.where(Incident.service_id == service_id)
    if incident_id:
        query = query.where(Incident.id == incident_id)
    elif status != "resolved":
        expected = (
            ServiceStatus.active
            if status == "active"
            else ServiceStatus.inactive
        )
        query = query.where(
            Incident.resolved_at.is_(None), Service.status == expected
        ).order_by(Incident.opened_at.desc())
    else:
        query = query.where(Incident.resolved_at.is_not(None)).order_by(
            Incident.resolved_at.desc()
        )
    rows = (
        await db.execute(query.order_by(Incident.id).offset(offset).limit(51))
    ).all()
    related = await opening_issues(db, [row[0].id for row in rows[:50]])
    return {
        "has_more": len(rows) > 50,
        "recovery_checks": HEALTHY_CHECKS,
        "items": [
            {
                "id": i.id,
                "service_id": i.service_id,
                "service": name,
                "environment": env,
                "paused": service_status != ServiceStatus.active
                and i.resolved_at is None,
                "objective": i.objective,
                "target": float(i.target),
                "severity": i.severity,
                "opened_at": i.opened_at,
                "resolved_at": i.resolved_at,
                "healthy_checks": i.healthy_checks,
                "timeline": i.timeline,
                "related_issues": related.get(i.id, []),
            }
            for i, name, env, service_status in rows[:50]
        ],
    }
