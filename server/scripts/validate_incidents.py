"""Replay synthetic minutes against the disposable pipeline database."""

import asyncio
import os
from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4

from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from core.config import settings
from core.database import async_session_factory as factory
from core.security import create_access_token
from main import app
from modules.telemetry.dashboard import dashboard_workspace_id
from modules.telemetry.enums import ServiceEnvironment, ServiceStatus
from modules.telemetry.models.metrics import service_metrics
from modules.telemetry.models.service import Service
from modules.telemetry.services.incidents import evaluate
from modules.telemetry.services.metrics import report
from modules.users.models import User


async def main():
    if (
        os.getenv("ISOLATED_PIPELINE_TEST") != "1"
        or settings.DB_HOST != "127.0.0.1"
    ):
        raise RuntimeError("Use infra/test-workers.sh")
    app.state.limiter.enabled = False
    start = datetime.now(UTC).replace(second=0, microsecond=0) - timedelta(
        minutes=30
    )
    minute = timedelta(minutes=1)
    sid = uuid4()
    async with factory.begin() as db:
        wid = await db.scalar(select(dashboard_workspace_id()))
        actor = await db.scalar(select(User.id).where(User.workspace_id == wid))
        db.add(
            Service(
                id=sid,
                name="Replay",
                slug=str(sid),
                workspace_id=wid,
                status=ServiceStatus.active,
                environment=ServiceEnvironment.production,
                latency_target=99,
            )
        )

    async def check(t):
        async with factory.begin() as db:
            await evaluate(db, wid, start + t * minute)

    async def sample(t, n, bad=0, slow=0, *, defer=False):
        async with factory.begin() as db:
            await db.execute(
                service_metrics.insert().values(
                    service_id=sid,
                    workspace_id=wid,
                    bucket=start + (t - 1) * minute,
                    requests=n,
                    failures=bad,
                    le_500=n - slow,
                )
            )
        if not defer:
            await asyncio.gather(check(t), check(t))

    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test/api/v1/"
    ) as client:
        client.headers["Authorization"] = "Bearer " + create_access_token(actor)

        async def history(status="active"):
            response = await client.get(
                "incidents", params={"service_id": str(sid), "status": status}
            )
            response.raise_for_status()
            return {i["objective"]: i for i in response.json()["items"]}

        await sample(1, 10, 1)
        assert not await history()
        await sample(2, 990, 9)
        first = (await history())["success"]
        assert first["severity"] == "warning"
        async with factory.begin() as db:
            service = await db.get(Service, sid)
            service.success_target = 99
        await sample(3, 1000, 30, 400)
        active = await history()
        assert active["latency"]["severity"] == "critical"
        assert active["success"]["id"] == first["id"]
        assert active["success"]["severity"] == "critical"
        assert active["success"]["target"] == 99.9
        async with factory() as db:
            with patch("modules.telemetry.services.metrics.datetime") as clock:
                clock.now.return_value = start + 2 * minute
                result = await report(db, service_id=sid)
            assert result["objectives"]["success_percent"] == 99
            assert (
                result["services"][0]["burn"]["success"]["state"]
                == "below_threshold"
            )
        await sample(4, 100000)
        assert (await history())["success"]["healthy_checks"] == 1
        await check(5)
        assert (await history())["success"]["healthy_checks"] == 0
        await sample(6, 100000)
        for t in range(8, 12):
            await sample(t, 100000)
        assert (await history())["success"]["healthy_checks"] == 4
        await sample(12, 100000)
        assert not await history()
        closed = await history("resolved")
        assert [x["action"] for x in closed["success"]["timeline"]] == [
            "opened",
            "escalated",
            "resolved",
        ]
        await sample(13, 1000000, 500000, defer=True)
        await asyncio.gather(check(14), check(14))
        assert (await history())["success"]["id"] != first["id"]
        async with factory.begin() as db:
            service = await db.get(Service, sid)
            service.status = ServiceStatus.inactive
        await check(15)
        assert not await history()
        assert "success" in await history("paused")
        async with factory.begin() as db:
            service = await db.get(Service, sid)
            service.status = ServiceStatus.active
        assert "success" in await history()
    print(
        "PASS concurrent incident replay, target snapshots, sparse traffic, escalation, recovery and recurrence"
    )


if __name__ == "__main__":
    asyncio.run(main())
