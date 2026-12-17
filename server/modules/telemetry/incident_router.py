from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Query
from sqlalchemy import select

from core.database import SessionDep
from modules.telemetry.dashboard import dashboard_workspace_id
from modules.telemetry.enums import ServiceStatus
from modules.telemetry.models.incident import Incident
from modules.telemetry.models.service import Service
from modules.telemetry.services.incidents import HEALTHY_CHECKS

incidents_router = APIRouter()


@incidents_router.get("/incidents")
async def list_incidents(
    db: SessionDep,
    status: Literal["active", "paused", "resolved"] = "active",
    service_id: UUID | None = None,
    offset: int = Query(0, ge=0),
):
    query = (
        select(Incident, Service.name, Service.environment)
        .join(Service, Service.id == Incident.service_id)
        .where(
            Incident.workspace_id == dashboard_workspace_id(),
            Service.workspace_id == Incident.workspace_id,
        )
    )
    if service_id:
        query = query.where(Incident.service_id == service_id)
    if status != "resolved":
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
    return {
        "has_more": len(rows) > 50,
        "recovery_checks": HEALTHY_CHECKS,
        "items": [
            {
                "id": i.id,
                "service_id": i.service_id,
                "service": name,
                "environment": env,
                "objective": i.objective,
                "target": float(i.target),
                "severity": i.severity,
                "opened_at": i.opened_at,
                "resolved_at": i.resolved_at,
                "healthy_checks": i.healthy_checks,
                "timeline": i.timeline,
            }
            for i, name, env in rows[:50]
        ],
    }
