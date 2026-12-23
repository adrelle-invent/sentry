"""Create a one-time development dashboard snapshot without sending notifications."""

import asyncio
from collections import Counter
from datetime import UTC, datetime, timedelta
from uuid import uuid4, uuid5

from sqlalchemy import or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

import models  # noqa: F401
from core.config import settings
from core.database import async_session_factory
from core.logger import get_logger
from modules.telemetry.enums import ServiceEnvironment, ServiceStatus
from modules.telemetry.models.event import Event
from modules.telemetry.models.issue import Issue
from modules.telemetry.models.metrics import service_metrics
from modules.telemetry.models.outbox import OutboxEvent, OutboxStatus
from modules.telemetry.models.service import Service
from modules.telemetry.services.analysis import Analysis
from modules.telemetry.services.incidents import transition
from modules.telemetry.services.issue_service import (
    apply_occurrences,
    compute_fingerprint,
)
from modules.telemetry.services.lifecycle import record
from modules.telemetry.services.metrics import BURN_WINDOWS
from modules.users.models import User, UserRole
from scripts.seed import _seed_workspace

logger = get_logger(__name__)
MINUTE = timedelta(minutes=1)
# name, route, first and last affected minutes before the snapshot, failure
SERVICES = (
    ("Checkout", "/checkout", 15, 1, "Payment gateway timed out"),
    (
        "Inventory",
        "/inventory/reserve",
        195,
        181,
        "Stock reservation lock timeout",
    ),
    ("Search", "/search", 60, 1, None),
    ("Identity", "/sessions", 0, 0, None),
)

DEMO_ANALYSIS = {
    "/checkout": Analysis(
        category="FH",
        scenario="During POST /checkout, the service waits for the payment gateway to authorize the transaction.",
        root_cause="Gateway latency may exceed the checkout timeout. The gateway could still authorize the payment after checkout stops waiting.",
        business_impact="A customer may see a failed checkout even if the payment succeeded. Retrying could create a duplicate charge.",
        recommendations=[
            "Compare gateway response times with the timeout configured for checkout.",
            "Check the payment status with the gateway before retrying an authorization.",
            "If the gateway supports idempotency keys, reuse the original key and verify that retries produce only one charge.",
        ],
    ),
    "/inventory/reserve": Analysis(
        category="CON",
        scenario="POST /inventory/reserve updates available stock when an order reserves an item.",
        root_cause="A transaction may hold a row lock while waiting for a network call. Other reservations for that item can then exceed the lock timeout.",
        business_impact="Orders for the same item may fail even when inventory is available.",
        recommendations=[
            "Check which transactions block stock updates during concurrent reservations.",
            "Move network calls outside the transaction that updates inventory.",
            "Run concurrent reservations for one item and verify both lock wait times and the final stock count.",
        ],
    ),
}

# Sparse historical samples plus 30 completions per minute for the latest six hours.
# Insert events only. PostgreSQL's normal triggers maintain the SLO counters.
TRAFFIC = text("""
WITH samples AS (
  SELECT age, n FROM generate_series(1,360) age CROSS JOIN generate_series(1,30) n
  UNION ALL SELECT age, 1 FROM generate_series(375,43200,15) age
), requests AS (
  SELECT age, n, CAST(:end_at AS timestamptz) - age * interval '1 minute'
      + n * interval '1 second' AS stamp,
      age BETWEEN :last AND :first AS affected,
      CAST(:failure AS text) AS failure,
      concat(CAST(:sid AS text), '-', age, '-', n) AS key
  FROM samples
), traffic AS (
  SELECT *, affected AND failure IS NOT NULL AND n <= 3 AS failed
  FROM requests
)
INSERT INTO events (workspace_id, service_id, idempotency_key, trace_id,
    occurred_at, created_at, event_type, level, message, attributes)
SELECT :wid, CAST(:sid AS uuid), key, md5(key), stamp, stamp,
    'http.request.completed', (CASE WHEN failed THEN 'error' ELSE 'info' END)::event_level,
    CASE WHEN failed THEN failure ELSE 'Request completed' END,
    json_build_object('http_endpoint', CAST(:route AS text), 'http_method', 'POST',
      'http_status_code', CASE WHEN failed THEN 503 ELSE 200 END,
      'duration_ms', CASE WHEN failed OR (affected AND failure IS NULL AND n <= 24)
          THEN 850 + n ELSE 35 + (age * 17 + n * 13) % 350 END)
FROM traffic
""")


async def seed_issue(db, service, owner, route, failure, resolved):
    events = list(
        await db.scalars(
            select(Event)
            .where(Event.service_id == service.id, Event.level == "error")
            .order_by(Event.occurred_at)
        )
    )
    issue = Issue(
        id=uuid4(),
        workspace_id=service.workspace_id,
        service_id=service.id,
        issue_number=1,
        title=failure,
        severity="medium",
        endpoint=route,
        method="POST",
        fingerprint=compute_fingerprint(
            service.id, "error", failure, route, "POST"
        ),
        first_seen_at=events[0].occurred_at,
        last_seen_at=events[-1].occurred_at,
        created_at=events[0].occurred_at,
        occurrence_count=0,
        **DEMO_ANALYSIS[route].model_dump(),
    )
    db.add(issue)
    apply_occurrences(issue, events, [])
    await db.flush()
    if resolved:
        record(
            db,
            issue,
            "resolve",
            issue.last_seen_at + 2 * MINUTE,
            actor=owner,
            note="Moved the network call outside the reservation transaction.",
        )


async def seed_incidents(db, service, owner, end, objective):
    """Replay the actual burn rules and store inbox history without delivery jobs."""
    m = service_metrics.c
    rows = await db.execute(
        select(m.bucket, m.requests, m.failures, m.le_500).where(
            m.service_id == service.id, m.bucket >= end - 720 * MINUTE
        )
    )
    samples = {
        bucket: Counter(requests=r, failures=f, le_500=fast)
        for bucket, r, f, fast in rows
    }
    windows = {size: Counter() for size in (1, *BURN_WINDOWS)}
    active = None
    for age in range(720, 0, -1):
        stamp = end - age * MINUTE
        for size, counts in windows.items():
            counts.update(samples.get(stamp, {}))
            counts.subtract(samples.get(stamp - size * MINUTE, {}))
        if age > 360:
            continue
        changed = transition(
            active, service, objective, windows, stamp + MINUTE, True
        )
        if changed is None:
            continue
        db.add(changed)
        action = changed.timeline[-1]["action"]
        db.add(
            OutboxEvent(
                workspace_id=service.workspace_id,
                recipient_id=owner.id,
                event_type="notification.in_app",
                status=OutboxStatus.published,
                payload={
                    "incident_id": str(changed.id),
                    "kind": "recovery"
                    if changed.resolved_at
                    else "degradation",
                    "message": f"{service.name} · {objective} incident {action}",
                },
                created_at=stamp + MINUTE,
                published_at=stamp + MINUTE,
            )
        )
        active = None if changed.resolved_at else changed


async def seed_demo(db: AsyncSession) -> bool:
    if settings.APP_ENV != "local":
        raise RuntimeError("Demo seeding requires APP_ENV=local.")
    workspace = await _seed_workspace(db)
    # Stable IDs survive renames. Slugs also recognize snapshots from the original seeder.
    slugs = {
        name: f"demo-{name.lower()}-{workspace.id.hex[:12]}"
        for name, *_ in SERVICES
    }
    ids = {name: uuid5(workspace.id, slug) for name, slug in slugs.items()}
    existing = set(
        await db.scalars(
            select(Service.id).where(
                Service.workspace_id == workspace.id,
                or_(
                    Service.id.in_(list(ids.values())),
                    Service.slug.in_(list(slugs.values())),
                ),
            )
        )
    )
    if existing:
        if len(existing) != len(SERVICES):
            raise RuntimeError(
                "Partial demo snapshot found. No services were changed."
            )
        for name, route, _, _, failure in SERVICES:
            if not failure:
                continue
            issue = await db.scalar(
                select(Issue)
                .where(
                    Issue.workspace_id == workspace.id,
                    Issue.service_id == ids[name],
                    Issue.issue_number == 1,
                    Issue.title == failure,
                    Issue.fingerprint
                    == compute_fingerprint(
                        ids[name], "error", failure, route, "POST"
                    ),
                )
                .with_for_update()
            )
            if issue:
                for field, value in DEMO_ANALYSIS[route].model_dump().items():
                    if getattr(issue, field) is None:
                        setattr(issue, field, value)
        logger.info("demo_already_seeded", slug=workspace.slug)
        return False
    owner = await db.scalar(
        select(User)
        .where(User.workspace_id == workspace.id, User.role == UserRole.owner)
        .order_by(User.created_at)
    )
    if owner is None:
        raise RuntimeError("Workspace owner missing after bootstrap")
    end = datetime.now(UTC).replace(second=0, microsecond=0)
    for name, route, first, last, failure in SERVICES:
        service = Service(
            workspace_id=workspace.id,
            id=ids[name],
            name=f"Demo · {name}",
            slug=slugs[name],
            environment=ServiceEnvironment.production,
            status=ServiceStatus.active,
        )
        db.add(service)
        await db.flush()
        await db.execute(
            TRAFFIC,
            dict(
                wid=workspace.id,
                sid=str(service.id),
                route=route,
                first=first,
                last=last,
                failure=failure,
                end_at=end,
            ),
        )
        if failure:
            await seed_issue(db, service, owner, route, failure, last > 1)
        if first:
            await seed_incidents(
                db, service, owner, end, "success" if failure else "latency"
            )
    return True


async def main():
    async with async_session_factory.begin() as db:
        created = await seed_demo(db)
    if created:
        logger.info(
            "demo_seeded",
            slug=settings.DASHBOARD_WORKSPACE_SLUG,
            services=len(SERVICES),
        )


if __name__ == "__main__":
    asyncio.run(main())
