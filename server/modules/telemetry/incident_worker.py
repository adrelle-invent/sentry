import asyncio
import signal
from datetime import UTC, datetime, timedelta

from sqlalchemy import select

import models  # noqa: F401
from core.cache import redis, stream_state
from core.database import async_session_factory, engine
from core.logger import get_logger
from modules.telemetry.heartbeat import heartbeat
from modules.telemetry.services.incidents import evaluate
from modules.tenancy.models import Workspace

logger = get_logger(__name__)


def completed_through(end: datetime, oldest_ms: int | None) -> datetime:
    if oldest_ms is None:
        return end
    queued = datetime.fromtimestamp(oldest_ms / 1000, UTC)
    return min(end, queued.replace(second=0, microsecond=0))


async def tick(end: datetime):
    depth, oldest = await stream_state(redis)
    ready = completed_through(end, oldest)
    if ready < end:
        logger.warning(
            "incident_evaluation_delayed",
            depth=depth,
            lag_seconds=(end - ready).total_seconds(),
        )

    async with async_session_factory() as db:
        ids = (await db.scalars(select(Workspace.id))).all()
    for workspace_id in ids:
        try:
            async with async_session_factory.begin() as db:
                await evaluate(db, workspace_id, ready)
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
                await heartbeat("incident_worker")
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
        await redis.aclose()
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(run())
