"""Exercise issue transitions in the populated, disposable pipeline database."""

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
from modules.telemetry.issue_auditor import run_issue_audit_once
from modules.telemetry.models.event import Event
from modules.telemetry.models.issue import Issue
from modules.telemetry.models.outbox import OutboxEvent
from modules.telemetry.worker import persist_batch
from modules.users.enums import UserRole
from modules.users.models import User


async def main():
    if (
        os.getenv("ISOLATED_PIPELINE_TEST") != "1"
        or settings.DB_HOST != "127.0.0.1"
    ):
        raise RuntimeError("Use infra/test-workers.sh")
    app.state.limiter.enabled = False
    async with factory() as db:
        actor = (await db.scalars(select(User))).one()
        issue = await db.scalar(
            select(Issue).where(Issue.occurrence_count == 1000)
        )
    path = f"issues/{issue.id}/activity"
    resolve = {"action": "resolve", "version": 0, "note": "  Fixed cleanup.  "}
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test/api/v1/"
    ) as client:
        assert (await client.get(path)).status_code == 401
        client.headers["Authorization"] = "Bearer " + create_access_token(
            actor.id
        )
        assert (await client.get(path)).json()["can_manage"] is False
        assert (await client.post(path, json=resolve)).status_code == 403
        async with factory.begin() as db:
            (await db.get(User, actor.id)).role = UserRole.admin
        assert (
            await client.get(f"issues/{uuid4()}/activity")
        ).status_code == 404
        results = await asyncio.gather(
            *(client.post(path, json=resolve) for _ in range(2))
        )
        assert sorted(r.status_code for r in results) == [200, 409]
        data = (await client.get(path)).json()
        assert data["status"] == "resolved" and data["undo_until"]
        assert data["items"][0]["note"] == "Fixed cleanup."
        items = (await client.get("issues?status=resolved")).json()["items"]
        assert [i["id"] for i in items] == [str(issue.id)]
        undo = {"action": "undo", "version": 1}
        assert (await client.post(path, json=undo)).status_code == 200
        assert (
            await client.post(path, json=dict(resolve, version=2))
        ).status_code == 200
        assert (await client.post(path, json=undo)).status_code == 409
        with patch("modules.telemetry.services.lifecycle.datetime") as clock:
            clock.now.return_value = datetime.now(UTC) + timedelta(seconds=11)
            assert (
                await client.post(path, json=dict(undo, version=3))
            ).status_code == 409
        reopened = await client.post(
            path, json={"action": "reopen", "version": 3}
        )
        assert [item["action"] for item in reopened.json()["items"]] == [
            "reopen",
            "resolve",
            "undo",
            "resolve",
        ]
        async with factory() as db:
            assert (
                await db.get(Issue, issue.id)
            ).last_seen_at == issue.last_seen_at
        start = datetime.now(UTC) - timedelta(hours=1)
        with patch("modules.telemetry.services.lifecycle.datetime") as clock:
            clock.now.return_value = start
            assert (
                await client.post(path, json=dict(resolve, version=4))
            ).status_code == 200
        async with factory() as db:
            sample = await db.scalar(
                select(Event).where(Event.issue_id == issue.id).limit(1)
            )

        async def replay(*minutes):
            async with factory.begin() as db:
                await persist_batch(
                    db,
                    [
                        dict(
                            workspace_id=issue.workspace_id,
                            service_id=issue.service_id,
                            message=sample.message,
                            level=sample.level,
                            attributes=sample.attributes,
                            occurred_at=start + timedelta(minutes=m),
                            idempotency_key=f"regression-{m}",
                        )
                        for m in minutes
                    ],
                )
            await asyncio.gather(
                run_issue_audit_once(factory), run_issue_audit_once(factory)
            )

        # The fifth event arrives late. First and last are exactly ten minutes apart.
        await replay(-1, 0, 1, 2, 4, 11, 25)
        data = (await client.get(path)).json()
        assert data["status"] == "resolved", data
        await replay(3, 3)
        data = (await client.get(path)).json()
        assert data["status"] == "open" and data["is_regression"]
        assert data["items"][0]["action"] == "regression"
        await replay(3, 5)
        async with factory() as db:
            alerts = (
                await db.scalars(
                    select(OutboxEvent).where(
                        OutboxEvent.workspace_id == issue.workspace_id,
                        OutboxEvent.event_type == "issue.alert",
                    )
                )
            ).all()
            assert (
                sum(
                    job.payload["title"].startswith("Regression:")
                    for job in alerts
                )
                == 1
            )
        assert (
            await client.post(path, json=dict(undo, version=5))
        ).status_code == 409
        assert (
            await client.post(path, json=dict(resolve, version=6))
        ).status_code == 200
        restored = await client.post(path, json=dict(undo, version=7))
        assert restored.json()["is_regression"]
        latest = restored.json()
        assert latest["has_more"]
        versions = [item["version"] for item in latest["items"]]
        assert versions == [8, 7, 6, 5, 4]
        older = (await client.get(path, params={"before": versions[-1]})).json()
        assert older["version"] == latest["version"]
        assert not older["has_more"]
        assert [item["version"] for item in older["items"]] == [3, 2, 1]
        print(
            "PASS: stale, sparse, duplicate and late arrivals, single regression alert"
        )
    print(
        "PASS: admin permissions, concurrent resolve, history, undo expiry, stale changes and manual reopen"
    )


if __name__ == "__main__":
    asyncio.run(main())
