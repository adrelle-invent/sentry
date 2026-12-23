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
    metric_minutes,
)
from modules.telemetry.models.service import Service

Period = Literal["24h", "7d", "30d"]
SUCCESS_TARGET = Decimal("99.9")
LATENCY_TARGET = 95
LATENCY_MS = 500
BURN_WINDOWS = (5, 30, 60, 360)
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


def targets(service=None):
    return (
        (
            service.success_target or SUCCESS_TARGET,
            service.latency_target or Decimal(LATENCY_TARGET),
        )
        if service
        else (SUCCESS_TARGET, Decimal(LATENCY_TARGET))
    )


def objectives(success, latency):
    return {
        **OBJECTIVES,
        "success_percent": float(success),
        "latency_percent": float(latency),
    }


def summarize(counts: Counter, success=SUCCESS_TARGET, latency=LATENCY_TARGET):
    n = counts["requests"]
    failed = counts["failures"]
    fast = counts[f"le_{LATENCY_MS}"]
    budget = Decimal(n) * (100 - success) / 100
    slow_budget = Decimal(n) * (100 - latency) / 100
    return {
        "events": counts["events"],
        "errors": counts["error_count"] + counts["fatal_count"],
        "requests": n,
        "failures": failed,
        "client_errors": counts["client_errors"],
        "success_percent": 100 * (n - failed) / n if n else None,
        "latency_percent": 100 * fast / n if n else None,
        "success_met": failed <= budget if n else None,
        "latency_met": fast * 100 >= n * latency if n else None,
        "budget_used_percent": float(100 * failed / budget) if budget else None,
        "failures_allowed": int(budget) if n else None,
        "slow_requests": n - fast,
        "slow_requests_allowed": int(slow_budget) if n else None,
        "latency_budget_used_percent": (
            float(100 * (n - fast) / slow_budget) if slow_budget else None
        ),
        **{f"p{p}_ms": percentile_upper(counts, p) for p in (50, 95, 99)},
    }


def burn_signal(
    windows: dict[int, Counter], *, latency: bool, target: Decimal | None = None
):
    """Compare traffic-weighted bad request fractions to the objective budget."""
    target = target or (Decimal(LATENCY_TARGET) if latency else SUCCESS_TARGET)
    rates = {}
    for minutes in BURN_WINDOWS:
        counts = windows.get(minutes, Counter())
        n = counts["requests"]
        bad = n - counts[f"le_{LATENCY_MS}"] if latency else counts["failures"]
        rates[minutes] = (
            Decimal(100 * bad) / (n * (100 - target)) if n else None
        )

    def exceeds(short: int, long: int, threshold: str):
        return all(
            rates[m] is not None and rates[m] >= Decimal(threshold)
            for m in (short, long)
        )

    if exceeds(5, 60, "14.4"):
        state = "critical"
    elif exceeds(30, 360, "6"):
        state = "warning"
    elif rates[5] is None:
        state = "unknown"
    else:
        state = "below_threshold"
    return {
        "state": state,
        "rates": {
            str(m): float(r) if r is not None else None
            for m, r in rates.items()
        },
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
        "slow_requests": counts["requests"] - counts[f"le_{LATENCY_MS}"],
    }


async def report(
    db: AsyncSession,
    period: Period = "30d",
    service_id: UUID | None = None,
    environment: str | None = None,
):
    start, end, step, size = window(period, datetime.now(UTC))
    m = metric_minutes.c
    selected = select(
        Service.id,
        Service.name,
        Service.slug,
        Service.environment,
        Service.success_target,
        Service.latency_target,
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
    # Split only the most recent six hours into disjoint age bands. Reuse
    # these rows for both period totals and the overlapping burn windows.
    band = case(
        *((m.bucket >= end - timedelta(minutes=n), n) for n in BURN_WINDOWS),
        else_=0,
    ).label("band")
    query = (
        select(
            m.service_id,
            slot,
            band,
            *(func.sum(m[k]).label(k) for k in COUNTERS),
        )
        .where(
            m.workspace_id == dashboard_workspace_id(),
            m.bucket >= start - (end - start),
            m.hour_start >= (start - (end - start)).replace(minute=0),
            m.hour_start < end,
            m.bucket < end,
            m.service_id.in_([s.id for s in services]),
        )
        .group_by(m.service_id, slot, band)
    )
    recent = defaultdict(lambda: defaultdict(Counter))
    current = defaultdict(Counter)
    previous = defaultdict(Counter)
    trend = [Counter() for _ in range(size)]
    for row in (await db.execute(query)).mappings():
        values = {key: int(row[key]) for key in COUNTERS}
        if row["band"]:
            for minutes in BURN_WINDOWS:
                if row["band"] <= minutes:
                    recent[row["service_id"]][minutes].update(values)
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
        success, latency = targets(s)
        rows.append(
            {
                "service_id": s.id,
                "name": s.name,
                "slug": s.slug,
                "environment": s.environment,
                "objectives": objectives(success, latency),
                "burn": {
                    "success": burn_signal(
                        recent[s.id], latency=False, target=success
                    ),
                    "latency": burn_signal(
                        recent[s.id], latency=True, target=latency
                    ),
                },
                "current": summarize(current[s.id], success, latency),
                "previous": summarize(previous[s.id], success, latency),
            }
        )
    overall = targets(services[0] if service_id and services else None)
    return {
        "period": period,
        "start": start,
        "end": end,
        "objectives": objectives(*overall),
        "current": summarize(totals, *overall),
        "previous": summarize(prior, *overall),
        "services": rows,
        "trend": [
            point(start + i * step, counts) for i, counts in enumerate(trend)
        ],
    }
