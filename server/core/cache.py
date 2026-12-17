import json
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI
from redis.asyncio import Redis
from redis.asyncio.retry import Retry
from redis.backoff import NoBackoff

from core.config import settings
from core.exceptions import AppError
from core.logger import get_logger

logger = get_logger(__name__)


redis = Redis(
    host=settings.REDIS_HOST,
    port=int(settings.REDIS_PORT),
    decode_responses=True,
    protocol=2,
    socket_timeout=2.0,
    socket_connect_timeout=1.0,
    retry=Retry(NoBackoff(), 0),
    health_check_interval=30,
)


@asynccontextmanager
async def cache_lifespan(app: FastAPI):
    """Probe Redis without preventing HTTP 503 responses during an outage."""
    try:
        await redis.ping()
        logger.info("redis_connection_established")
    except Exception as e:
        logger.error("redis_connection_failed", error=str(e))
        # Start in degraded mode so ingestion can return HTTP 503.

    yield

    """Gracefully close the Redis connection pool on shutdown."""
    await redis.aclose()
    logger.info("redis_connection_closed_gracefully")


class Cache:
    def __init__(self, client: Redis):
        self.client = client

    async def xadd(self, stream_key: str, raw: dict, source: str = "internal"):
        ids = await self.xadd_batch(stream_key, [raw], source)
        return ids[0] if ids else None

    async def xadd_batch(
        self, stream_key: str, items: list[dict], source: str = "internal"
    ) -> list[str]:
        if not items:
            return []
        result = await self.client.eval(
            ENQUEUE,
            2,
            stream_key,
            f"ingest:rate:{source}",
            settings.EVENT_STREAM_CAPACITY,
            settings.INGEST_REQUESTS_PER_SECOND,
            *(
                json.dumps(item, allow_nan=False, separators=(",", ":"))
                for item in items
            ),
        )
        if result == -1:
            raise AppError("Ingestion rate exceeded", 429, "INGEST_LIMIT")
        return result


# One round trip per request. Reject a whole batch before writing if full.
# Leave headroom for consumer groups, keys and stream overhead. Redis with
# maxmemory=0 has no configured memory ceiling.
MEMORY_GUARD = """
local info = redis.call('INFO', 'memory')
local limit = tonumber(string.match(info, 'maxmemory:(%d+)'))
local used = tonumber(string.match(info, 'used_memory:(%d+)'))
local budget = limit * 0.9 - used
"""


async def queue_ready(client: Redis) -> bool:
    return bool(
        await client.eval(
            MEMORY_GUARD
            + """
        if limit > 0 and budget <= 0 then return 0 end
        return redis.call('XLEN', KEYS[1]) < tonumber(ARGV[1]) and 1 or 0
        """,
            1,
            "events",
            settings.EVENT_STREAM_CAPACITY,
        )
    )


ENQUEUE = (
    MEMORY_GUARD
    + """
if limit > 0 then
    for i = 3, #ARGV do budget = budget - #ARGV[i] - 128 end
    if budget <= 0 then return {} end
end
local requests = redis.call('INCR', KEYS[2])
if requests == 1 then redis.call('EXPIRE', KEYS[2], 1) end
if requests > tonumber(ARGV[2]) then return -1 end
if redis.call('XLEN', KEYS[1]) + #ARGV - 2 > tonumber(ARGV[1]) then return {} end
local ids = {}
for i = 3, #ARGV do
    ids[#ids + 1] = redis.call('XADD', KEYS[1], '*', 'payload', ARGV[i])
end
return ids
"""
)

cache = Cache(client=redis)


def get_cache() -> Cache:
    return cache


CacheDep = Annotated[Cache, Depends(get_cache)]


# Read only the ID over the network, never the event body. XACKDEL removes
# entries after commit, so the oldest entry includes pending and unread work.
async def stream_state(client: Redis) -> tuple[int, int | None]:
    depth, oldest = await client.eval(
        """
        local head = redis.call('XRANGE', KEYS[1], '-', '+', 'COUNT', 1)
        return {redis.call('XLEN', KEYS[1]), head[1] and head[1][1] or ''}
        """,
        1,
        "events",
    )
    return int(depth), int(oldest.split("-")[0]) if oldest else None
