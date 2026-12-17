"""Exercise the history worker in the disposable migration database."""

import asyncio
import os
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from sqlalchemy import select, text

import models  # noqa: F401
from core.config import settings
from core.database import async_session_factory as factory
from modules.telemetry.models.event import Event
from modules.telemetry.models.issue import Issue
from modules.telemetry.services.archive import archive_batch, cleanup, restore
from modules.telemetry.services.metrics import report
from modules.telemetry.services.rollups import compact


class Storage:
    def __init__(self):
        self.data = {}
        self.mode = "offline"

    def upload(self, key, data):
        self.data[key] = data
        if self.mode == "offline":
            raise OSError("interrupted")
        return data if self.mode == "ok" else b"bad"

    def delete(self, key):
        self.data.pop(key, None)


async def main():
    if (
        os.getenv("ISOLATED_PIPELINE_TEST") != "1"
        or settings.DB_HOST != "127.0.0.1"
    ):
        raise RuntimeError("Use infra/test-workers.sh")
    now = datetime.now(UTC).replace(minute=25, second=0, microsecond=0)
    store = Storage()
    async with factory.begin() as db:
        issue = await db.scalar(
            select(Issue).where(Issue.occurrence_count > 100)
        )
        wid, sid = issue.workspace_id, issue.service_id
        iid = issue.id
        issue.occurrence_count += 1
        occurrences = issue.occurrence_count

    def event(key, age, *, error=False):
        return Event(
            workspace_id=wid,
            service_id=sid,
            occurred_at=now - age,
            idempotency_key=key,
            issue_id=iid if error else None,
            message="private-token",
            level="error" if error else "info",
            event_type="http.request.completed",
            attributes={
                "http_status_code": 503 if error else 200,
                "duration_ms": 320,
                "secret": "private-token",
            },
        )

    async def reports():
        async with factory() as db:
            with patch("modules.telemetry.services.metrics.datetime") as clock:
                clock.now.return_value = now
                return [
                    await report(db, p, service_id=sid) for p in ("7d", "30d")
                ]

    async def roll():
        for daily in (False, True):
            async with factory.begin() as db:
                await compact(db, wid, now, daily=daily)

    async with factory.begin() as db:
        db.add_all(
            [
                event("old-error", timedelta(days=30, minutes=1), error=True),
                event("edge", timedelta(days=30) - timedelta(minutes=1)),
                event("log", timedelta(days=8)),
                event("ancient", timedelta(days=95)),
                event("recent", timedelta(days=1)),
            ]
        )
    before = await reports()
    await roll()
    assert await reports() == before
    for mode, exc in (("offline", OSError), ("corrupt", ValueError)):
        store.mode = mode
        try:
            await archive_batch(factory, store, wid, now)
        except exc:
            pass
        else:
            raise AssertionError("Unverified upload accepted")
        async with factory() as db:
            assert await db.scalar(
                select(Event.id).where(Event.idempotency_key == "ancient")
            )
    store.mode = "ok"
    count = 0
    while n := await archive_batch(factory, store, wid, now):
        count += n
    assert count == 4
    assert await reports() == before
    async with factory.begin() as db:
        assert (await db.get(Issue, iid)).occurrence_count == occurrences
        assert (
            await db.scalar(
                text(
                    "SELECT sum(occurrences) FROM issue_history WHERE issue_id=:iid"
                ),
                {"iid": iid},
            )
            == 1
        )
        manifests = (
            (
                await db.execute(
                    text(
                        "SELECT * FROM event_archives WHERE verified_at IS NOT NULL"
                    )
                )
            )
            .mappings()
            .all()
        )
        assert len(manifests) == len(store.data)
        for row in manifests:
            data = store.data[row["object_key"]]
            restored = restore(data, row["checksum"], row["row_count"])
            assert "private-token" not in str(restored.to_pylist())
            assert all(
                item["workspace_id"] == str(wid)
                for item in restored.to_pylist()
            )
        assert (
            await db.scalar(
                text(
                    "SELECT sum(events) FROM metrics_day WHERE workspace_id=:wid"
                ),
                {"wid": wid},
            )
            == 1
        )
        db.add(event("log", timedelta(days=8)))
    async with factory() as db:
        assert not await db.scalar(
            select(Event.id).where(Event.idempotency_key == "log")
        )
    assert await reports() == before
    async with factory.begin() as db:
        db.add(event("late", timedelta(days=8)))
    late = await reports()
    assert late[1]["current"]["events"] == before[1]["current"]["events"] + 1
    await roll()
    assert await archive_batch(factory, store, wid, now) == 1
    assert await reports() == late
    assert await cleanup(factory, store, wid, now) == 1
    await cleanup(factory, store, wid, now + timedelta(days=91))
    assert not store.data
    print(
        "PASS rollups, exact windows, late arrivals, verified Parquet restore, failed uploads, replay and expiry"
    )


if __name__ == "__main__":
    asyncio.run(main())
