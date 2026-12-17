import asyncio
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import delete, select, update

import models  # noqa: F401
from core.config import settings
from core.database import async_session_factory, engine
from core.logger import get_logger
from modules.telemetry.heartbeat import heartbeat
from modules.telemetry.models.issue import Issue
from modules.telemetry.models.outbox import OutboxEvent, OutboxStatus
from modules.telemetry.services.alert_service import AlertPayload, AlertService
from modules.telemetry.services.analysis import ChatAnalyzer, IssueAnalyzer
from modules.telemetry.services.embeddings import run_indexer, space
from modules.telemetry.services.notifications import email, fanout

logger = get_logger(__name__)
MAX_ATTEMPTS = 5
LEASE_SECONDS = 90


async def claim(factory, kind: str):
    now = datetime.now(UTC)
    async with factory.begin() as db:
        job = await db.scalar(
            select(OutboxEvent)
            .where(
                OutboxEvent.status.in_(
                    [OutboxStatus.pending, OutboxStatus.processing]
                ),
                OutboxEvent.event_type == kind,
                OutboxEvent.available_at <= now,
            )
            .order_by(OutboxEvent.available_at, OutboxEvent.id)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if job is not None:
            if job.attempts >= MAX_ATTEMPTS:
                job.status = OutboxStatus.failed
                return None
            job.status = OutboxStatus.processing
            job.attempts += 1
            job.available_at = now + timedelta(seconds=LEASE_SECONDS)
        return job


async def deliver(
    factory, job, alerts: AlertService, analyzer: IssueAnalyzer | None
):
    if job.workspace_id is None:
        raise ValueError("Missing workspace")
    payload = job.payload
    if job.event_type == "notification.transition":
        return await fanout(factory, job)
    if job.event_type == "notification.email":
        return await email(factory, job)
    if job.event_type == "issue.alert":
        alert = AlertPayload(
            **{
                **payload,
                "workspace_id": job.workspace_id,
                "issue_id": UUID(payload["issue_id"]),
                "service_id": UUID(payload["service_id"]),
            }
        )
        result = await alerts.notify_issue(alert)
        if result.status in ("failed", "undelivered", "canceled"):
            raise RuntimeError("Notification rejected")
        return None
    if analyzer is None:
        raise ValueError("No analyzer configured")
    async with factory() as db:
        issue = await db.scalar(
            select(Issue).where(
                Issue.workspace_id == job.workspace_id,
                Issue.id == UUID(payload["issue_id"]),
            )
        )
        if issue is None:
            raise ValueError("Issue missing")
        summary = {
            "title": issue.title,
            "endpoint": (issue.endpoint or "").partition("?")[0],
            "method": issue.method,
            "severity": issue.severity,
            "occurrences": issue.occurrence_count,
        }
    return await analyzer.analyze(summary)


async def dispatch_once(factory, kind, alerts, analyzer=None):
    job = await claim(factory, kind)
    if job is None:
        return False
    analysis = None
    try:
        async with asyncio.timeout(45):
            analysis = await deliver(factory, job, alerts, analyzer)
        status = OutboxStatus.published
    except Exception as exc:
        status = (
            OutboxStatus.failed
            if job.attempts >= MAX_ATTEMPTS
            else OutboxStatus.pending
        )
        logger.warning(
            "outbox_delivery_error",
            job_id=str(job.id),
            attempt=job.attempts,
            error_type=type(exc).__name__,
        )
    now = datetime.now(UTC)
    async with factory.begin() as db:
        # A worker whose lease expired must not finalize a newer attempt.
        current = await db.scalar(
            select(OutboxEvent)
            .where(
                OutboxEvent.id == job.id,
                OutboxEvent.status == OutboxStatus.processing,
                OutboxEvent.attempts == job.attempts,
            )
            .with_for_update()
        )
        if current is None:
            return True
        current.status = status
        if status == OutboxStatus.published:
            current.published_at = now
            if analysis is not None:
                await db.execute(
                    update(Issue)
                    .where(
                        Issue.workspace_id == job.workspace_id,
                        Issue.id == UUID(job.payload["issue_id"]),
                    )
                    .values(**analysis.model_dump())
                )
        else:
            current.available_at = now + timedelta(
                seconds=5 * 2 ** (job.attempts - 1)
            )
    return True


async def run(kind, analyzer=None):
    alerts = AlertService()
    while True:
        try:
            sent = await dispatch_once(
                async_session_factory, kind, alerts, analyzer
            )
            if kind == "issue.alert":
                await heartbeat("outbox_worker")
            if sent:
                continue
        except Exception as exc:
            logger.error("outbox_database_error", error_type=type(exc).__name__)
        await asyncio.sleep(2)


async def prune_published(factory, cutoff):
    # Only terminal, published rows are eligible. Never expire leases or failures.
    async with factory.begin() as db:
        batch = (
            select(OutboxEvent.id)
            .where(
                OutboxEvent.status == OutboxStatus.published,
                OutboxEvent.published_at < cutoff,
            )
            .order_by(OutboxEvent.published_at)
            .limit(1000)
            .with_for_update(skip_locked=True)
        )
        result = await db.execute(
            delete(OutboxEvent)
            .where(OutboxEvent.id.in_(batch))
            .execution_options(synchronize_session=False)
        )
        return result.rowcount


async def run_cleanup(days: int):
    while True:
        try:
            count = await prune_published(
                async_session_factory, datetime.now(UTC) - timedelta(days=days)
            )
        except Exception:
            logger.exception("outbox_cleanup_failed")
            count = 0
        await asyncio.sleep(1 if count == 1000 else 3600)


async def main():
    try:
        async with asyncio.TaskGroup() as group:
            if settings.OUTBOX_RETENTION_DAYS:
                group.create_task(run_cleanup(settings.OUTBOX_RETENTION_DAYS))
            group.create_task(run("issue.alert"))
            if space():
                group.create_task(run_indexer(async_session_factory))
            group.create_task(run("notification.transition"))
            if settings.SMTP_HOST and settings.SMTP_FROM:
                group.create_task(run("notification.email"))
            if settings.ISSUE_AI_MODEL:
                key = settings.ISSUE_AI_API_KEY
                analyzer = ChatAnalyzer(
                    settings.ISSUE_AI_BASE_URL,
                    settings.ISSUE_AI_MODEL,
                    key.get_secret_value() if key else None,
                )
                group.create_task(run("issue.analysis", analyzer))
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
