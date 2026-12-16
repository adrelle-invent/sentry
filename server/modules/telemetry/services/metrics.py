"""Workspace-scoped event-time reports from additive minute counters."""

from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Literal
from uuid import UUID

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from modules.telemetry.dashboard import dashboard_workspace_id
from modules.telemetry.models.metrics import (
    COUNTERS,
    LATENCY_BOUNDS,
    service_metrics,
)
from modules.telemetry.models.service import Service

Period = Literal["24h", "7d", "30d"]
SUCCESS_TARGET = Decimal("99.9")
LATENCY_TARGET = 95
LATENCY_MS = 500
OBJECTIVES = {
    "success_percent": float(SUCCESS_TARGET),
    "latency_percent": LATENCY_TARGET,
    "latency_ms": LATENCY_MS,
    "window_days": 30,
}


def window(period: Period, now: datetime):
    # Include the current partial minute. Use UTC and half-open intervals.
    end = now.astimezone(UTC).replace(second=0, microsecond=0) + timedelta(
        minutes=1
    )
    if period == "24h":
        size, step = 24, timedelta(hours=1)
    else:
        size, step = int(period[:-1]), timedelta(days=1)
    return end - size * step, end, step, size


def percentile_upper(counts: Counter, percentile: int):
    if not counts["requests"]:
        return None
    return next(
        (
            ms
            for ms in LATENCY_BOUNDS
            if counts[f"le_{ms}"] * 100 >= counts["requests"] * percentile
        ),
        None,
    )


def summarize(counts: Counter):
    n = counts["requests"]
    failed = counts["failures"]
    fast = counts[f"le_{LATENCY_MS}"]
    budget = Decimal(n) * (100 - SUCCESS_TARGET) / 100
    return {
        "events": counts["events"],
        "errors": counts["error_count"] + counts["fatal_count"],
        "requests": n,
        "failures": failed,
        "client_errors": counts["client_errors"],
        "success_percent": 100 * (n - failed) / n if n else None,
        "latency_percent": 100 * fast / n if n else None,
        "success_met": failed <= budget if n else None,
        "latency_met": fast * 100 >= n * LATENCY_TARGET if n else None,
        "budget_used_percent": float(100 * failed / budget) if budget else None,
        "failures_allowed": int(budget) if n else None,
        **{f"p{p}_ms": percentile_upper(counts, p) for p in (50, 95, 99)},
    }


def point(timestamp: datetime, counts: Counter):
    return {
        "timestamp": timestamp,
        "total_count": counts["events"],
        "info_count": counts["info_count"] + counts["debug_count"],
        "warning_count": counts["warn_count"],
        "error_count": counts["error_count"] + counts["fatal_count"],
        "fatal_count": counts["fatal_count"],
        "requests": counts["requests"],
        "failures": counts["failures"],
    }


async def report(
    db: AsyncSession,
    period: Period = "30d",
    service_id: UUID | None = None,
    environment: str | None = None,
):
    start, end, step, size = window(period, datetime.now(UTC))
    m = service_metrics.c
    selected = select(
        Service.id, Service.name, Service.slug, Service.environment
    ).where(Service.workspace_id == dashboard_workspace_id())
    if service_id:
        selected = selected.where(Service.id == service_id)
    if environment:
        selected = selected.where(Service.environment == environment)
    services = (await db.execute(selected.order_by(Service.slug))).all()
    slot = case(
        (m.bucket < start, -1),
        else_=func.floor(
            func.extract("epoch", m.bucket - start) / step.total_seconds()
        ),
    ).label("slot")
    query = (
        select(m.service_id, slot, *(func.sum(m[k]).label(k) for k in COUNTERS))
        .where(
            m.workspace_id == dashboard_workspace_id(),
            m.bucket >= start - (end - start),
            m.bucket < end,
            m.service_id.in_([s.id for s in services]),
        )
        .group_by(m.service_id, slot)
    )
    current = defaultdict(Counter)
    previous = defaultdict(Counter)
    trend = [Counter() for _ in range(size)]
    for row in (await db.execute(query)).mappings():
        values = {key: int(row[key]) for key in COUNTERS}
        idx = int(row["slot"])
        if idx < 0:
            previous[row["service_id"]].update(values)
        else:
            current[row["service_id"]].update(values)
            trend[idx].update(values)
    totals = Counter()
    prior = Counter()
    rows = []
    for s in services:
        totals.update(current[s.id])
        prior.update(previous[s.id])
        rows.append(
            {
                "service_id": s.id,
                "name": s.name,
                "slug": s.slug,
                "environment": s.environment,
                "current": summarize(current[s.id]),
                "previous": summarize(previous[s.id]),
            }
        )
    return {
        "period": period,
        "start": start,
        "end": end,
        "objectives": OBJECTIVES,
        "current": summarize(totals),
        "previous": summarize(prior),
        "services": rows,
        "trend": [
            point(start + i * step, counts) for i, counts in enumerate(trend)
        ],
    }
