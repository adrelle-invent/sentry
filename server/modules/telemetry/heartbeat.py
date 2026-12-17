"""Record completed polling cycles, including successful idle polls."""

from pathlib import Path
from time import monotonic

from redis import RedisError

from core.cache import redis
from core.logger import get_logger

ROLES = (
    "events_consumer",
    "issue_auditor",
    "incident_worker",
    "outbox_worker",
    "history_worker",
)
TTL = 150
MARKER = Path("/tmp/worker-progress")
_last = -float("inf")
logger = get_logger(__name__)


async def heartbeat(role: str):
    global _last
    now = monotonic()
    if now - _last < 10:
        return
    _last = now
    try:
        MARKER.touch()
    except OSError:
        logger.exception("heartbeat_marker_failed")
    try:
        await redis.set(f"worker:alive:{role}", "1", ex=TTL)
    except RedisError:
        logger.warning("heartbeat_unpublished", role=role)


async def worker_status(client):
    values = await client.mget([f"worker:alive:{role}" for role in ROLES])
    return dict(zip(ROLES, map(bool, values), strict=True))
