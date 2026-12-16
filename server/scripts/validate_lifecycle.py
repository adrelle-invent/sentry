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
from modules.telemetry.models.issue import Issue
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
    print(
        "PASS: admin permissions, concurrent resolve, history, undo expiry, stale changes and manual reopen"
    )


if __name__ == "__main__":
    asyncio.run(main())
