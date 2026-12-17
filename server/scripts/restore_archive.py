"""Recover a verified partition to a new local file for offline analysis."""

import argparse
import asyncio
from pathlib import Path
from uuid import UUID

import boto3
from sqlalchemy import text

from core.config import settings
from core.database import async_session_factory, engine
from modules.telemetry.services.archive import S3, restore


async def recover(factory, store, wid, key, output):
    async with factory() as db:
        record = (
            await db.execute(
                text("""SELECT checksum,row_count FROM event_archives
            WHERE workspace_id=:wid AND object_key=:key AND verified_at IS NOT NULL
            AND expired_at IS NULL AND expires_at>now()"""),
                {"wid": wid, "key": key},
            )
        ).one_or_none()
    if not record:
        raise ValueError("No current verified partition for this workspace")
    data = await asyncio.to_thread(store.download, key)
    table = restore(data, record.checksum, record.row_count)
    if set(table.column("workspace_id").to_pylist()) != {str(wid)}:
        raise ValueError("Unexpected workspace in partition")
    with output.open("xb") as file:
        file.write(data)
    return table.num_rows


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=UUID)
    parser.add_argument("object_key")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if not settings.ARCHIVE_BUCKET:
        parser.error("ARCHIVE_BUCKET required")
    store = S3(
        boto3.client("s3", endpoint_url=settings.ARCHIVE_ENDPOINT),
        settings.ARCHIVE_BUCKET,
    )
    try:
        count = await recover(
            async_session_factory,
            store,
            args.workspace,
            args.object_key,
            args.output,
        )
        print(f"Recovered {count} verified records")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
