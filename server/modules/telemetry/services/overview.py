"""Operational snapshot without report history, issue evidence or timelines."""

from collections import Counter
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from modules.telemetry.audit import SEVERITIES
from modules.telemetry.dashboard import dashboard_workspace_id
from modules.telemetry.enums import ServiceStatus
from modules.telemetry.models.incident import Evaluation, Incident
from modules.telemetry.models.issue import Issue
from modules.telemetry.models.metrics import metric_minutes
from modules.telemetry.models.service import Service
from modules.telemetry.services.metrics import (
    LATENCY_MS,
    objectives,
    summarize,
    targets,
    window,
)


async def overview(db: AsyncSession):
    workspace = dashboard_workspace_id()
    start, end, _, _ = window("30d", datetime.now(UTC))
    m = metric_minutes.c
    fast = f"le_{LATENCY_MS}"
    counts = (
        select(
            m.service_id,
            *(func.sum(m[k]).label(k) for k in ("requests", "failures", fast)),
        )
        .where(
            m.workspace_id == workspace,
            m.hour_start >= start.replace(minute=0),
            m.hour_start < end,
            m.bucket >= start,
            m.bucket < end,
        )
        .group_by(m.service_id)
        .subquery()
    )
    evaluated = (
        select(Evaluation.evaluated_at)
        .where(Evaluation.workspace_id == workspace)
        .scalar_subquery()
    )
    rows = await db.execute(
        select(
            Service.id,
            Service.name,
            Service.environment,
            Service.success_target,
            Service.latency_target,
            counts.c.requests,
            counts.c.failures,
            counts.c[fast],
            evaluated.label("evaluated_at"),
        )
        .outerjoin(counts, counts.c.service_id == Service.id)
        .where(Service.workspace_id == workspace)
        .order_by(Service.slug)
    )
    services = []
    totals = Counter(requests=0, failures=0, slow_requests=0)
    evaluated_at = None
    for row in rows:
        evaluated_at = row.evaluated_at
        values = Counter(
            {
                k: int(row._mapping[k] or 0)
                for k in ("requests", "failures", fast)
            }
        )
        totals.update(
            requests=values["requests"],
            failures=values["failures"],
            slow_requests=values["requests"] - values[fast],
        )
        goals = targets(row)
        metrics = summarize(values, *goals)
        services.append(
            {
                "service_id": row.id,
                "name": row.name,
                "environment": row.environment,
                "objectives": objectives(*goals),
                "current": {
                    k: metrics[k]
                    for k in (
                        "requests",
                        "success_percent",
                        "success_met",
                        "latency_percent",
                        "latency_met",
                        "budget_used_percent",
                    )
                },
            }
        )

    active = (
        (
            await db.execute(
                select(
                    Incident.id,
                    Service.name.label("service"),
                    Service.environment,
                    Incident.objective,
                    Incident.target,
                    Incident.severity,
                    Incident.healthy_checks,
                    func.count().over().label("total"),
                )
                .join(Service, Service.id == Incident.service_id)
                .where(
                    Incident.workspace_id == workspace,
                    Service.workspace_id == workspace,
                    Incident.resolved_at.is_(None),
                    Service.status == ServiceStatus.active,
                )
                .order_by(Incident.opened_at.desc(), Incident.id)
                .limit(5)
            )
        )
        .mappings()
        .all()
    )
    issues = await db.execute(
        select(Issue.id, Issue.title, Issue.severity)
        .where(Issue.workspace_id == workspace, Issue.status == "open")
        .order_by(Issue.last_seen_at.desc(), Issue.id)
        .limit(5)
    )
    return {
        "evaluated_at": evaluated_at,
        "services": services,
        "current": dict(totals),
        "incident_count": active[0]["total"] if active else 0,
        "incidents": [
            {k: v for k, v in row.items() if k != "total"} for row in active
        ],
        "issues": [
            {
                "id": i.id,
                "title": i.title,
                "severity": SEVERITIES.get(
                    (i.severity or "unknown").lower(),
                    (i.severity or "unknown").upper(),
                ),
            }
            for i in issues
        ],
    }
