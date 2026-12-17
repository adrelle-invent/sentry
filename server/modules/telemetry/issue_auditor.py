import asyncio
import signal

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

import models  # noqa: F401
from core.database import async_session_factory, engine
from core.logger import get_logger
from modules.telemetry.heartbeat import heartbeat
from modules.telemetry.services.issue_service import IssueService

logger = get_logger(__name__)

ISSUE_AUDIT_INTERVAL_SEC = 2


async def run_issue_audit_once(
    session_factory: async_sessionmaker[AsyncSession],
    issue_service: IssueService | None = None,
) -> dict[str, int]:
    service = issue_service or IssueService()
    async with session_factory() as session:
        async with session.begin():
            summary = await service.audit_unassigned_events(session)
    if summary["audited_events"]:
        logger.info("issue_audit_completed", **summary)
    return summary


async def run_issue_auditor() -> None:
    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    logger.info(
        "issue_auditor_started",
        interval_seconds=ISSUE_AUDIT_INTERVAL_SEC,
    )

    try:
        while not stop_event.is_set():
            try:
                summary = await run_issue_audit_once(async_session_factory)
                await heartbeat("issue_auditor")
                if summary["audited_events"]:
                    continue
            except Exception:
                logger.exception("issue_audit_failed")

            try:
                await asyncio.wait_for(
                    stop_event.wait(),
                    timeout=ISSUE_AUDIT_INTERVAL_SEC,
                )
            except TimeoutError:
                continue
    finally:
        logger.info("issue_auditor_stopped")
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(run_issue_auditor())
