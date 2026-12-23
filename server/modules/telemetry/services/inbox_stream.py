"""Live invalidations only. PostgreSQL remains authoritative for inbox data."""

from time import monotonic

from redis.exceptions import RedisError

from core.cache import redis
from core.logger import get_logger

logger = get_logger(__name__)


def channel(workspace_id, recipient_id):
    return f"inbox:{workspace_id}:{recipient_id}"


async def notify(workspace_id, recipients):
    if not recipients:
        return
    try:
        async with redis.pipeline(transaction=False) as pipe:
            for uid in recipients:
                pipe.publish(channel(workspace_id, uid), "changed")
            await pipe.execute()
    except (RedisError, OSError):
        # Delivery already committed. A reconnect or periodic refresh catches up.
        logger.warning("inbox_signal_unavailable")


async def changes(workspace_id, recipient_id):
    try:
        async with redis.pubsub() as subscription:
            await subscription.subscribe(channel(workspace_id, recipient_id))
            # Bound connection lifetime so every reconnect rechecks credentials.
            until = monotonic() + 300
            while monotonic() < until:
                event = await subscription.get_message(timeout=12)
                if event is None:
                    yield ": heartbeat\n\n"
                elif event["type"] in ("subscribe", "message"):
                    yield "data: changed\n\n"
    except (TimeoutError, RedisError, OSError):
        return
