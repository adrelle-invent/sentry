"""Exercise delivery using disposable tenants and a fake SMTP transport."""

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
from modules.telemetry.models.outbox import OutboxEvent, OutboxStatus
from modules.telemetry.outbox_worker import (
    claim,
    dispatch_once,
    prune_published,
)
from modules.telemetry.services.inbox_stream import changes
from modules.telemetry.services.notifications import enqueue, fanout
from modules.tenancy.models import Workspace
from modules.users.models import User


async def main():
    if (
        os.getenv("ISOLATED_PIPELINE_TEST") != "1"
        or settings.DB_HOST != "127.0.0.1"
    ):
        raise RuntimeError("Use infra/test-workers.sh")
    app.state.limiter.enabled = False
    settings.SMTP_HOST = "example.invalid"
    settings.SMTP_FROM = "alerts@example.invalid"
    settings.SMTP_USERNAME = None
    async with factory.begin() as db:
        owner = (await db.scalars(select(User))).one()
        other = Workspace(slug="foreign", name="Other")
        db.add(other)
        await db.flush()

        def member(wid, active=True):
            user = User(
                workspace_id=wid,
                email=f"{uuid4()}@example.org",
                email_verified_at=datetime.now(UTC),
                password="disabled",
                first_name="Test",
                last_name="Member",
                avatar_url="",
                is_active=active,
            )
            db.add(user)
            return user

        # The preceding migration rollback deletes all prior notification jobs.
        issue_id = uuid4()
        enqueue(
            db,
            owner.workspace_id,
            "test:issue",
            "new_issue",
            "New issue",
            issue_id=issue_id,
        )
    async with factory.begin() as db:
        viewer = member(owner.workspace_id)
        foreign = member(other.id)
        member(owner.workspace_id, False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test/api/v1/"
    ) as client:

        def login(user):
            client.headers["Authorization"] = "Bearer " + create_access_token(
                user.id
            )

        async def inbox():
            response = await client.get("notifications")
            response.raise_for_status()
            return response.json()

        assert (await client.get("notifications")).status_code == 401
        login(foreign)
        assert (await client.get("notifications")).status_code == 401
        login(viewer)
        prefs = (await inbox())["preferences"]
        assert prefs["degradation"] == {"in_app": True, "email": True}
        assert not prefs["recovery"]["email"]
        prefs["degradation"] = {"in_app": False, "email": False}
        assert (
            await client.put("notifications/preferences", json=prefs)
        ).is_success
        assert (await inbox())["preferences"] == prefs
        async with factory.begin() as db:
            enqueue(
                db,
                owner.workspace_id,
                "test:degradation",
                "degradation",
                "Service degraded",
            )
            enqueue(
                db,
                owner.workspace_id,
                "test:recovery",
                "recovery",
                "Service recovered",
            )
        stream = changes(viewer.workspace_id, viewer.id)
        assert "changed" in await asyncio.wait_for(anext(stream), 3)
        while await dispatch_once(factory, "notification.transition", None):
            pass
        async with factory() as db:
            job = await db.scalar(
                select(OutboxEvent).where(
                    OutboxEvent.delivery_key == "test:degradation"
                )
            )
        assert "changed" in await asyncio.wait_for(anext(stream), 3)
        await stream.aclose()
        await fanout(factory, job)
        assert [i["message"] for i in (await inbox())["items"]] == [
            "Service recovered"
        ]
        assert (await inbox())["unread_count"] == 1
        path = f"notifications/{(await inbox())['items'][0]['id']}/read"
        login(owner)
        assert (await client.put(path)).json()["updated"] == 0
        login(viewer)
        assert (await client.put(path)).json()["updated"] == 1
        assert (await client.put(path)).json()["updated"] == 0
        assert (await inbox())["unread_count"] == 0
        assert (await inbox())["items"][0]["read_at"]
        login(owner)
        count = (await inbox())["unread_count"]
        assert count > 0
        assert (await client.put("notifications/read-all")).json()[
            "updated"
        ] == count
        assert (await inbox())["unread_count"] == 0
        items = (await inbox())["items"]
        assert sum(i["message"] == "Service degraded" for i in items) == 1
        assert any(i["issue_id"] == str(issue_id) for i in items)
        assert {i["kind"] for i in items} == {
            "degradation",
            "recovery",
            "regression",
            "new_issue",
        }
        async with factory() as db:
            jobs = (
                await db.scalars(
                    select(OutboxEvent).where(
                        OutboxEvent.event_type == "notification.email"
                    )
                )
            ).all()
            assert jobs and all(
                j.recipient_id == owner.id
                and j.payload["kind"] == "degradation"
                for j in jobs
            )
            assert (
                sum(j.payload["message"] == "Service degraded" for j in jobs)
                == 1
            )
    # Simulate a crash after claim, then a transient provider failure.
    kind = "notification.email"
    lost = await claim(factory, kind)

    async def expire(status):
        async with factory.begin() as db:
            row = await db.get(OutboxEvent, lost.id)
            assert row.status == status
            row.available_at = datetime.now(UTC) - timedelta(days=1)

    with patch("core.mail.smtplib.SMTP") as transport:
        smtp = transport.return_value.__enter__.return_value
        smtp.send_message.side_effect = [OSError("temporary"), None]
        await expire(OutboxStatus.processing)
        assert await dispatch_once(factory, kind, None)
        await expire(OutboxStatus.pending)
        assert await dispatch_once(factory, kind, None)
        first, second = [
            call.args[0] for call in smtp.send_message.call_args_list
        ]
        assert first["Message-ID"] == second["Message-ID"]
        assert second["To"] == owner.email
        assert smtp.starttls.call_count == 2
    async with factory() as db:
        row = await db.get(OutboxEvent, lost.id)
        assert row.attempts == 3 and row.status == OutboxStatus.published
    cutoff = datetime.now(UTC) - timedelta(days=90)
    async with factory.begin() as db:
        old = await db.get(OutboxEvent, lost.id)
        old.published_at = cutoff - timedelta(days=1)
        failed = OutboxEvent(
            workspace_id=owner.workspace_id,
            event_type="issue.alert",
            payload={},
            status=OutboxStatus.failed,
            created_at=old.published_at,
        )
        db.add(failed)
    assert await prune_published(factory, cutoff) == 1
    async with factory() as db:
        assert await db.get(OutboxEvent, lost.id) is None
        assert await db.get(OutboxEvent, failed.id) is not None
        assert await db.get(OutboxEvent, job.id) is not None
    print(
        "PASS personal preferences, tenant isolation, duplicate fanout, lease recovery and SMTP retry"
    )


if __name__ == "__main__":
    asyncio.run(main())
