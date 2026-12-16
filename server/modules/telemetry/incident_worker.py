import asyncio
import signal
from datetime import UTC, datetime, timedelta

from sqlalchemy import select

import models  # noqa: F401
from core.database import async_session_factory, engine
from core.logger import get_logger
from modules.telemetry.services.incidents import evaluate
from modules.tenancy.models import Workspace

logger = get_logger(__name__)


async def tick(end: datetime):
    async with async_session_factory() as db:
        ids = (await db.scalars(select(Workspace.id))).all()
    for workspace_id in ids:
        try:
            async with async_session_factory.begin() as db:
                await evaluate(db, workspace_id, end)
        except Exception:
            logger.exception(
                "incident_evaluation_failed", workspace_id=str(workspace_id)
            )


async def run():
    stop = asyncio.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        asyncio.get_running_loop().add_signal_handler(sig, stop.set)
    try:
        while not stop.is_set():
            end = (datetime.now(UTC) - timedelta(seconds=10)).replace(
                second=0, microsecond=0
            )
            try:
                await tick(end)
            except Exception:
                logger.exception("incident_tick_failed")
            delay = (
                end + timedelta(seconds=70) - datetime.now(UTC)
            ).total_seconds()
            try:
                await asyncio.wait_for(stop.wait(), timeout=max(1, delay))
            except TimeoutError:
                pass
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(run())
