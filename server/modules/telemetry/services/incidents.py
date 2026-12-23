"""Evaluate completed UTC minutes, independently of event processing."""

from collections import Counter
from datetime import datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from modules.telemetry.enums import ServiceStatus
from modules.telemetry.models.incident import Evaluation, Incident
from modules.telemetry.models.metrics import service_metrics
from modules.telemetry.models.service import Service
from modules.telemetry.services.metrics import (
    BURN_WINDOWS,
    burn_signal,
    targets,
)
from modules.telemetry.services.notifications import enqueue

MINUTE = timedelta(minutes=1)
MIN_REQUESTS = 100
HEALTHY_CHECKS = 5
MAX_REPLAY_MINUTES = 5


def transition(
    active: Incident | None,
    service: Service,
    objective: str,
    windows: dict[int, Counter],
    end: datetime,
    consecutive: bool,
):
    if (
        not windows.get(1, Counter())["requests"]
        or windows[5]["requests"] < MIN_REQUESTS
    ):
        if active:
            active.healthy_checks = 0
        return None
    latency = objective == "latency"
    success_target, latency_target = targets(service)
    target = (
        active.target
        if active
        else (latency_target if latency else success_target)
    )
    signal = burn_signal(windows, latency=latency, target=target)
    state = signal["state"]
    if active is None:
        if state not in ("warning", "critical"):
            return None
        active = Incident(
            id=uuid4(),
            workspace_id=service.workspace_id,
            service_id=service.id,
            objective=objective,
            target=target,
            severity=state,
            opened_at=end,
            healthy_checks=0,
            timeline=[],
        )
        action = "opened"
    elif state == "below_threshold":
        active.healthy_checks = (
            active.healthy_checks if consecutive else 0
        ) + 1
        if active.healthy_checks < HEALTHY_CHECKS:
            return None
        active.resolved_at = end
        action = "resolved"
    else:
        active.healthy_checks = 0
        if state != "critical" or active.severity == "critical":
            return None
        active.severity = state
        action = "escalated"
    active.timeline = [
        *active.timeline,
        {
            "action": action,
            "at": end.isoformat(),
            "rates": signal["rates"],
            "requests_5m": windows[5]["requests"],
        },
    ]
    return active


async def evaluate(db: AsyncSession, workspace_id: UUID, end: datetime):
    # Serialize workers per tenant. Cursor and all transitions commit together.
    await db.execute(
        insert(Evaluation)
        .values(workspace_id=workspace_id, evaluated_at=end - MINUTE)
        .on_conflict_do_nothing()
    )
    cursor = await db.get(
        Evaluation, workspace_id, with_for_update=True, populate_existing=True
    )
    if cursor.evaluated_at >= end:
        return
    # Bound work after long outages. A gap breaks the recovery streak.
    first = max(
        cursor.evaluated_at + MINUTE, end - (MAX_REPLAY_MINUTES - 1) * MINUTE
    )
    while first <= end:
        await evaluate_minute(
            db, workspace_id, first, cursor.evaluated_at == first - MINUTE
        )
        cursor.evaluated_at = first
        # Sessions disable autoflush. A later minute must see earlier transitions.
        await db.flush()
        first += MINUTE


async def evaluate_minute(
    db: AsyncSession, workspace_id: UUID, end: datetime, consecutive: bool
):
    services = {
        s.id: s
        for s in await db.scalars(
            select(Service).where(
                Service.workspace_id == workspace_id,
                Service.status == ServiceStatus.active,
            )
        )
    }
    opened = {
        (i.service_id, i.objective): i
        for i in await db.scalars(
            select(Incident).where(
                Incident.workspace_id == workspace_id,
                Incident.resolved_at.is_(None),
            )
        )
    }
    m = service_metrics.c
    fields = ("requests", "failures", "le_500")
    periods = (1, *BURN_WINDOWS)
    query = (
        select(
            m.service_id,
            *(
                func.sum(m[key])
                .filter(m.bucket >= end - MINUTE * n)
                .label(f"{key}_{n}")
                for n in periods
                for key in fields
            ),
        )
        .where(
            m.workspace_id == workspace_id,
            m.bucket >= end - MINUTE * max(periods),
            m.bucket < end,
        )
        .group_by(m.service_id)
    )
    samples = {}
    for row in (await db.execute(query)).mappings():
        samples[row["service_id"]] = {
            n: Counter({key: int(row[f"{key}_{n}"] or 0) for key in fields})
            for n in periods
        }
    for (sid, _), incident in opened.items():
        if sid not in services:
            incident.healthy_checks = 0
    for sid, service in services.items():
        for objective in ("success", "latency"):
            changed = transition(
                opened.get((sid, objective)),
                service,
                objective,
                samples.get(sid, {}),
                end,
                consecutive,
            )
            if changed:
                db.add(changed)
                action = changed.timeline[-1]["action"]
                enqueue(
                    db,
                    workspace_id,
                    f"incident:{changed.id}:{action}",
                    "recovery" if action == "resolved" else "degradation",
                    f"{service.name} ({service.environment.value}) · {objective} incident {action} · {changed.severity} · target {changed.target}%",
                    incident_id=changed.id,
                )
