"""Opt-in archival and compaction, serialized per workspace."""

import asyncio
from datetime import UTC, datetime

import boto3
from sqlalchemy import select, text

import models  # noqa: F401
from core.config import settings
from core.database import async_session_factory as factory
from core.database import engine
from core.logger import get_logger
from modules.telemetry.heartbeat import heartbeat
from modules.telemetry.services.archive import S3, archive_batch, cleanup
from modules.telemetry.services.rollups import compact
from modules.tenancy.models import Workspace

logger = get_logger(__name__)


async def maintain(store, wid):
    # A session lock spans object I/O without keeping a transaction open.
    async with engine.connect() as conn:
        params = {"name": f"history:{wid}"}
        acquired = await conn.scalar(
            text("SELECT pg_try_advisory_lock(hashtextextended(:name,0))"),
            params,
        )
        await conn.commit()
        if not acquired:
            return False
        try:
            now = datetime.now(UTC)
            moved = 0
            for daily in (False, True):
                async with factory.begin() as db:
                    moved += await compact(db, wid, now, daily=daily)
            deleted = await cleanup(factory, store, wid, now)
            archived = await archive_batch(
                factory, store, wid, now, settings.ARCHIVE_DAYS
            )
            if archived or moved or deleted:
                logger.info(
                    "history_batch",
                    workspace_id=str(wid),
                    archived=archived,
                    rollups=moved,
                    removed=deleted,
                )
            return bool(archived or moved or deleted)
        finally:
            await conn.execute(
                text("SELECT pg_advisory_unlock(hashtextextended(:name,0))"),
                params,
            )


async def main():
    if not settings.ARCHIVE_BUCKET:
        raise RuntimeError(
            "Configure ARCHIVE_BUCKET before starting history_worker"
        )
    store = S3(
        boto3.client("s3", endpoint_url=settings.ARCHIVE_ENDPOINT),
        settings.ARCHIVE_BUCKET,
    )
    try:
        while True:
            async with factory() as db:
                workspaces = (await db.scalars(select(Workspace.id))).all()
            busy = False
            for wid in workspaces:
                try:
                    busy |= await maintain(store, wid)
                except Exception as exc:
                    logger.error(
                        "history_batch_failed",
                        workspace_id=str(wid),
                        error_type=type(exc).__name__,
                    )
            await heartbeat("history_worker")
            await asyncio.sleep(0.1 if busy else 60)
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
