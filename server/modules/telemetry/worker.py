import asyncio
import json
import os
import signal
import socket
from typing import Any

from redis.asyncio import Redis, ResponseError
from sqlalchemy import select, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import DataError, IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

import models  # noqa: F401
from core.config import settings
from core.database import async_session_factory, engine
from core.logger import get_logger
from modules.telemetry.heartbeat import heartbeat
from modules.telemetry.models.event import Event
from modules.telemetry.models.service import Service
from modules.telemetry.schemas.event import QueuedEvent
from modules.telemetry.services.request_metrics import (
    aggregate_requests,
    lock_keys,
    metrics_only,
    prune_keys,
)

logger = get_logger(__name__)

STREAM_KEY = "events"
GROUP_NAME = "telemetry-events"
CONSUMER_NAME = f"{os.getenv('CONSUMER_NAME', 'events')}-{socket.gethostname()}-{os.getpid()}"

BATCH_SIZE = 500
BLOCK_MS = 2000
MIN_IDLE_MS = 30000
RECLAIM_INTERVAL_SEC = 10.0


def decode_payload(fields: dict[Any, Any]) -> dict[str, Any]:
    raw_payload = fields.get("payload") or fields.get(b"payload")
    if raw_payload is None:
        raise ValueError("Missing 'payload' field in stream entry")

    if isinstance(raw_payload, bytes):
        text = raw_payload.decode("utf-8")
    else:
        text = str(raw_payload)

    parsed = json.loads(text)
    if not isinstance(parsed, dict):
        raise ValueError("Decoded payload must be a JSON object")
    return parsed


async def ensure_consumer_group(redis: Redis) -> None:
    try:
        await redis.xgroup_create(
            name=STREAM_KEY,
            groupname=GROUP_NAME,
            id="0",
            mkstream=True,
        )
        logger.info(
            "Created consumer group '%s' on stream '%s'", GROUP_NAME, STREAM_KEY
        )
    except ResponseError as exc:
        if "BUSYGROUP" in str(exc):
            logger.debug("Consumer group '%s' already exists", GROUP_NAME)
        else:
            raise


async def persist_batch(db: AsyncSession, rows: list[dict]) -> None:
    # One lookup for all service/workspace pairs, including on replay.
    pairs = {(r["workspace_id"], r["service_id"]) for r in rows}
    valid = set(
        (
            await db.execute(
                select(Service.workspace_id, Service.id)
                .where(tuple_(Service.workspace_id, Service.id).in_(pairs))
                .with_for_update(read=True, key_share=True)
            )
        ).all()
    )
    accepted = [
        r for r in rows if (r["workspace_id"], r["service_id"]) in valid
    ]
    if len(accepted) != len(rows):
        logger.warning(
            "events_discarded_invalid_service", count=len(rows) - len(accepted)
        )
    if not accepted:
        return
    # First valid occurrence wins, even if a duplicate changes retention class.
    unique = {}
    for row in accepted:
        unique.setdefault((row["workspace_id"], row["idempotency_key"]), row)
    await lock_keys(db, unique)
    metrics, evidence = [], []
    for row in unique.values():
        (metrics if metrics_only(row) else evidence).append(row)
    stmt = (
        insert(Event.__table__)
        .returning(Event.id)
        .on_conflict_do_nothing(
            index_elements=[Event.workspace_id, Event.idempotency_key]
        )
    )
    try:
        async with db.begin_nested():
            if evidence:
                await db.execute(stmt, evidence)
            if metrics:
                await aggregate_requests(db, metrics)
    except (DataError, IntegrityError) as exc:
        if len(accepted) == 1:
            if not isinstance(exc, DataError):
                raise
            logger.warning(
                "event_discarded_data_error",
                sqlstate=getattr(exc.orig, "sqlstate", None),
            )
            return
        middle = len(accepted) // 2
        await persist_batch(db, accepted[:middle])
        await persist_batch(db, accepted[middle:])


async def process_entry(
    redis: Redis,
    async_session_factory: async_sessionmaker[AsyncSession],
    entries,
) -> None:
    if not entries:
        return
    rows = []
    for stream_id, fields in entries:
        try:
            event = QueuedEvent.model_validate(decode_payload(fields))
            rows.append(event.model_dump(exclude={"issue_id"}))
        except (ValueError, TypeError, RecursionError) as exc:
            logger.warning(
                "malformed_event_discarded",
                stream_id=str(stream_id),
                reason=type(exc).__name__,
            )
    if rows:
        async with async_session_factory() as session, session.begin():
            await persist_batch(session, rows)
    # Redis 8.2+. Never trim pending or unread entries from another group.
    await redis.execute_command(
        "XACKDEL",
        STREAM_KEY,
        GROUP_NAME,
        "ACKED",
        "IDS",
        len(entries),
        *(entry[0] for entry in entries),
    )


async def reclaim_pending_entries(
    redis: Redis,
    async_session_factory: async_sessionmaker[AsyncSession],
) -> None:
    next_start_id = "0-0"
    while True:
        # redis-py xautoclaim returns (next_start_id, claimed_entries, deleted_ids)
        next_start_id, claimed_entries, _ = await redis.xautoclaim(
            name=STREAM_KEY,
            groupname=GROUP_NAME,
            consumername=CONSUMER_NAME,
            min_idle_time=MIN_IDLE_MS,
            start_id=next_start_id,
            count=BATCH_SIZE,
        )

        if claimed_entries:
            await process_entry(redis, async_session_factory, claimed_entries)

        if next_start_id in ("0-0", b"0-0"):
            break


async def expire_replay_keys():
    while True:
        try:
            async with async_session_factory.begin() as db:
                removed = await prune_keys(db)
        except Exception as exc:
            logger.error("key_cleanup_failed", error_type=type(exc).__name__)
            removed = 0
        await asyncio.sleep(0.1 if removed else 60)


async def run_worker() -> None:
    # Decode individual entries ourselves so invalid UTF-8 cannot break XREADGROUP.
    redis = Redis(
        host=settings.REDIS_HOST,
        port=settings.REDIS_PORT,
        decode_responses=False,
        protocol=2,
        socket_timeout=5,
        socket_connect_timeout=3,
    )
    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    last_reclaim = 0.0
    connected = False
    delay = 1
    cleanup = asyncio.create_task(expire_replay_keys())
    try:
        while not stop_event.is_set():
            try:
                if not connected:
                    await ensure_consumer_group(redis)
                    # Clean up acknowledged entries from older worker versions.
                    await redis.execute_command(
                        "XTRIM", STREAM_KEY, "MAXLEN", "=", 0, "ACKED"
                    )
                    connected = True
                now = loop.time()
                if now - last_reclaim >= RECLAIM_INTERVAL_SEC:
                    last_reclaim = now
                    await reclaim_pending_entries(redis, async_session_factory)
                streams = await redis.xreadgroup(
                    groupname=GROUP_NAME,
                    consumername=CONSUMER_NAME,
                    streams={STREAM_KEY: ">"},
                    count=BATCH_SIZE,
                    block=BLOCK_MS,
                )
                for _, entries in streams or []:
                    await process_entry(redis, async_session_factory, entries)
                await heartbeat("events_consumer")
                delay = 1
            except Exception as exc:
                connected = False
                logger.error(
                    "consumer_retry", error_type=type(exc).__name__, delay=delay
                )
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=delay)
                except TimeoutError:
                    delay = min(delay * 2, 30)
    finally:
        logger.info("Shutting down worker %s...", CONSUMER_NAME)
        cleanup.cancel()
        await asyncio.gather(cleanup, return_exceptions=True)
        await redis.aclose()
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(run_worker())
