"""Destructive integration assertions for a fresh, isolated test container only."""

import asyncio
import os
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock
from uuid import uuid4

from httpx import ASGITransport, AsyncClient
from redis.asyncio import Redis
from redis.asyncio.retry import Retry
from redis.backoff import NoBackoff
from sqlalchemy import func, select

from core.cache import Cache, get_cache
from core.config import settings
from core.database import async_session_factory as factory
from core.security import get_password_hash
from main import app
from modules.telemetry.issue_auditor import run_issue_audit_once
from modules.telemetry.models.access_key import AccessKey
from modules.telemetry.models.event import Event
from modules.telemetry.models.issue import Issue
from modules.telemetry.models.outbox import OutboxEvent
from modules.telemetry.models.service import Service
from modules.telemetry.outbox_worker import dispatch_once
from modules.telemetry.services.access_key_service import generate_access_key
from modules.telemetry.services.analysis import Analysis
from modules.telemetry.worker import (
    GROUP_NAME,
    ensure_consumer_group,
    process_entry,
)
from modules.tenancy.models import Workspace
from modules.users.models import User, UserRole


async def main():
    if (
        os.getenv("ISOLATED_PIPELINE_TEST") != "1"
        or settings.DB_HOST != "127.0.0.1"
        or settings.REDIS_HOST != "127.0.0.1"
    ):
        raise RuntimeError("Run only in the isolated pipeline container")
    redis = Redis(host="127.0.0.1", protocol=2, decode_responses=False)
    settings.ISSUE_AI_MODEL = "fake"
    settings.INGEST_REQUESTS_PER_SECOND = 200
    settings.EVENT_STREAM_CAPACITY = 1100
    workspace = uuid4()
    service = uuid4()
    async with factory.begin() as db:
        assert not await db.scalar(select(func.count()).select_from(Workspace))
        db.add(
            Workspace(
                id=workspace,
                slug=settings.DASHBOARD_WORKSPACE_SLUG,
                name="Test",
            )
        )
        await db.flush()
        db.add(
            Service(
                id=service,
                workspace_id=workspace,
                slug="api",
                name="API",
                environment="production",
                status="active",
            )
        )
        await db.flush()
        raw_key, prefix, digest = generate_access_key()
        key = AccessKey(
            workspace_id=workspace,
            name="pipeline",
            key_prefix=prefix,
            key_hash=digest,
            services=[await db.get(Service, service)],
        )
        db.add(key)
        password = uuid4().hex
        user = User(
            workspace_id=workspace,
            email="owner@example.org",
            email_verified_at=datetime.now(UTC),
            password=get_password_hash(password),
            role=UserRole.owner,
            first_name="Test",
            last_name="Owner",
            avatar_url="",
            is_active=True,
        )
        db.add(user)
    await ensure_consumer_group(redis)
    assert await redis.xlen("events") == 0
    base = {
        "workspace_id": str(workspace),
        "service_id": str(service),
        "level": "error",
        "attributes": {"method": "GET"},
    }
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test/api/v1/"
    ) as client:
        valid = dict(base, message="scope test")
        key_spec = {
            "workspace_id": str(workspace),
            "name": "provisioned",
            "service_ids": [str(service)],
        }
        assert (
            await client.post("access-keys", json=key_spec)
        ).status_code == 401
        credentials = {"email": user.email, "password": password}
        assert (
            await client.post(
                "auth/login", json={**credentials, "password": "wrong"}
            )
        ).status_code == 401
        login = await client.post("auth/login", json=credentials)
        assert login.status_code == 200, login.text
        admin_headers = {
            "Authorization": "Bearer " + login.json()["access_token"]
        }
        assert (await client.get("http://test/readyz")).status_code == 200
        state = await client.get("pipeline", headers=admin_headers)
        assert state.status_code == 200, state.text
        assert state.json()["global_stream_depth"] == 0
        created = await client.post(
            "access-keys", json=key_spec, headers=admin_headers
        )
        assert created.status_code == 201, created.text
        path = "access-keys/" + created.json()["id"]
        issued = {"X-API-Key": created.json()["raw_key"]}
        assert (
            await client.patch(
                path, headers=admin_headers, json={"service_ids": []}
            )
        ).status_code == 200
        assert (
            await client.post("events", json=valid, headers=issued)
        ).status_code == 403
        assert (
            await client.delete(path, headers=admin_headers)
        ).status_code == 204
        assert (
            await client.post("events", json=valid, headers=issued)
        ).status_code == 401
        async with factory.begin() as db:
            (await db.get(User, user.id)).role = UserRole.member
        assert (
            await client.post(
                "access-keys", headers=admin_headers, json=key_spec
            )
        ).status_code == 403
        print(
            "PASS: login, admin authorization, assignment removal, and revocation"
        )

        assert (await client.post("events", json=valid)).status_code == 401
        client.headers["X-API-Key"] = raw_key + "wrong"
        assert (await client.post("events", json=valid)).status_code == 401
        client.headers["X-API-Key"] = raw_key
        for invalid in (
            dict(valid, workspace_id=str(uuid4())),
            dict(valid, service_id=str(uuid4())),
        ):
            assert (
                await client.post("events", json=invalid)
            ).status_code == 403
            assert (
                await client.post(
                    "events/batch", json={"events": [valid, invalid]}
                )
            ).status_code == 403
        async with factory.begin() as db:
            stored = await db.get(AccessKey, key.id)
            stored.is_active = False
        assert (await client.post("events", json=valid)).status_code == 401
        async with factory.begin() as db:
            stored = await db.get(AccessKey, key.id)
            stored.is_active = True
            stored.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        assert (await client.post("events", json=valid)).status_code == 401
        async with factory.begin() as db:
            stored = await db.get(AccessKey, key.id)
            stored.expires_at = None
            (await db.get(Service, service)).status = "inactive"
        assert (await client.post("events", json=valid)).status_code == 403
        async with factory.begin() as db:
            (await db.get(Service, service)).status = "active"
        assert await redis.xlen("events") == 0
        # Preload the counter so this check never races a one-second window.
        counter = "ingest:rate:127.0.0.1"
        await redis.set(counter, settings.INGEST_REQUESTS_PER_SECOND, ex=60)
        try:
            limited = await client.post(
                "events/batch", json={"events": [valid]}
            )
            assert limited.status_code == 429, limited.text
            assert limited.json()["errors"][0]["code"] == "INGEST_LIMIT"
            assert await redis.xlen("events") == 0
        finally:
            await redis.delete(counter)
        # Force a real connection failure without affecting the stream.
        async with Redis(
            host="127.0.0.1",
            port=1,
            socket_connect_timeout=0.1,
            retry=Retry(NoBackoff(), 0),
        ) as offline:
            app.dependency_overrides[get_cache] = lambda: Cache(offline)
            try:
                for route, body in [
                    ("events", dict(base, message="offline")),
                    (
                        "events/batch",
                        {"events": [dict(base, message="offline")]},
                    ),
                ]:
                    assert (
                        await client.post(route, json=body)
                    ).status_code == 503
            finally:
                app.dependency_overrides.pop(get_cache)
        client.headers.update(admin_headers)
        assert (await client.get("events/reliability")).json()[
            "percent"
        ] is None
        # The disposable Redis starts without a memory ceiling.
        used = (await redis.info("memory"))["used_memory"]
        await redis.config_set("maxmemory", int(used * 1.03))
        try:
            assert (await client.get("http://test/readyz")).status_code == 503
            rejected = await client.post(
                "events/batch", json={"events": [valid]}
            )
            assert rejected.status_code == 503, rejected.text
            assert await redis.xlen("events") == 0
        finally:
            await redis.config_set("maxmemory", 0)
        assert (await client.get("http://test/readyz")).status_code == 200
        for batch in range(11):
            start = (batch % 10) * 100
            rows = [
                dict(base, message=f"Timeout {i}", idempotency_key=f"test-{i}")
                for i in range(start, start + 100)
            ]
            r = await client.post("events/batch", json={"events": rows})
            assert r.status_code == 202, r.text
        assert (await client.get("http://test/readyz")).status_code == 503
        r = await client.post("events", json=dict(base, message="full"))
        assert r.status_code == 503, r.text
        for _ in range(7):
            assert (
                await client.post("events/batch", json={"events": rows})
            ).status_code == 503
        assert (await client.delete(f"services/{service}")).status_code == 405
        async with factory.begin() as db:
            (await db.get(Service, service)).status = "inactive"
        await redis.xadd("events", {"payload": b"\xff"})
        entries = await redis.xreadgroup(
            GROUP_NAME, "test", {"events": ">"}, count=1
        )
        await redis.execute_command(
            "XTRIM", "events", "MAXLEN", "=", 0, "ACKED"
        )
        assert await redis.xlen("events") == 1101
        await process_entry(redis, factory, entries[0][1])
        while streams := await redis.xreadgroup(
            GROUP_NAME, "test", {"events": ">"}, count=200
        ):
            await process_entry(redis, factory, streams[0][1])
        assert await redis.xlen("events") == 0
        assert (await redis.xpending("events", GROUP_NAME))["pending"] == 0
        async with factory() as db:
            assert (
                await db.scalar(select(func.count()).select_from(Event)) == 1000
            )
        async with factory.begin() as db:
            (await db.get(Service, service)).status = "active"
        seen = set()
        cursor = "start"
        while cursor:
            response = await client.get(
                "events",
                params={"cursor": cursor, "size": 97, "level": "error"},
            )
            response.raise_for_status()
            page = response.json()
            for event in page["items"]:
                assert event["id"] not in seen
                seen.add(event["id"])
            cursor = page["next_cursor"]
        assert len(seen) == 1000
        counts = await asyncio.gather(
            run_issue_audit_once(factory), run_issue_audit_once(factory)
        )
        assert sum(c["audited_events"] for c in counts) == 1000
        async with factory() as db:
            issue = (await db.scalars(select(Issue))).one()
            assert issue.occurrence_count == 1000 and issue.risk_score == 8
            assert (
                await db.scalar(
                    select(func.count())
                    .select_from(Event)
                    .where(Event.issue_id == issue.id)
                )
                == 1000
            )
            assert (
                await db.scalar(select(func.count()).select_from(OutboxEvent))
                == 3
            )
            transition = (
                await db.scalars(
                    select(OutboxEvent).where(
                        OutboxEvent.event_type == "notification.transition"
                    )
                )
            ).one()
            assert transition.payload["kind"] == "new_issue"
            assert transition.payload["issue_id"] == str(issue.id)
        metric = (await client.get("events/reliability")).json()
        assert metric["percent"] == 0 and metric["meets_target"] is False, (
            metric
        )
        alerts = AsyncMock()
        alerts.notify_issue.side_effect = RuntimeError("unavailable")
        assert await dispatch_once(factory, "issue.alert", alerts)
        async with factory.begin() as db:
            job = await db.scalar(
                select(OutboxEvent).where(
                    OutboxEvent.event_type == "issue.alert"
                )
            )
            assert (
                job.status == "pending"
                and job.attempts == 1
                and not job.published_at
            )
            job.available_at = datetime.now(UTC) - timedelta(seconds=1)
        alerts.notify_issue.side_effect = None
        alerts.notify_issue.return_value.status = "sent"
        results = await asyncio.gather(
            *(dispatch_once(factory, "issue.alert", alerts) for _ in range(2))
        )
        assert sum(results) == 1 and alerts.notify_issue.await_count == 2
        analyzer = AsyncMock()
        analyzer.analyze.return_value = Analysis(
            category="FH",
            scenario="Timeout",
            root_cause="Possible contention",
            business_impact="Possible delay",
            recommendations=["Check latency"],
        )
        await dispatch_once(factory, "issue.analysis", alerts, analyzer)
        async with factory() as db:
            assert (
                await db.scalar(
                    select(func.count())
                    .select_from(OutboxEvent)
                    .where(OutboxEvent.status == "published")
                )
                == 2
            )
            assert await db.scalar(select(Issue.category)) == "FH"
        history = (await client.get("events/alerts")).json()
        assert len(history) == 1 and history[0]["status"] == "published"
        info = dict(base, message="ordinary", level="info")
        fatal = dict(base, message="fatal", level="fatal")
        assert (
            await client.post("events/batch", json={"events": [info, fatal]})
        ).status_code == 202
        items = await redis.xreadgroup(GROUP_NAME, "test", {"events": ">"})
        await process_entry(redis, factory, items[0][1])
        summary = await run_issue_audit_once(factory)
        assert summary["audited_events"] == 1 and summary["alerts_queued"] == 1
        async with factory.begin() as db:
            stale = await db.scalar(
                select(OutboxEvent).where(
                    OutboxEvent.status == "pending",
                    OutboxEvent.event_type == "issue.alert",
                )
            )
            stale.status = "processing"
            stale.attempts = 4
            stale.available_at = datetime.now(UTC) - timedelta(seconds=1)
        alerts.notify_issue.side_effect = RuntimeError("offline")
        assert await dispatch_once(factory, "issue.alert", alerts)
        async with factory() as db:
            failed = await db.get(OutboxEvent, stale.id)
            assert failed.status == "failed" and failed.attempts == 5
        completed = dict(
            info, event_type="http.request.completed", span_id="span1"
        )
        records = []
        for idx, (status, ms) in enumerate(
            [(200, 500), (302, 10), (404, 700), (503, 1100), (204, 400)]
        ):
            timestamp = datetime.now(UTC) - timedelta(
                hours=26 if idx == 4 else 1
            )
            records.append(
                dict(
                    completed,
                    idempotency_key=f"request-{idx}",
                    occurred_at=timestamp.isoformat(),
                    attributes={
                        "http_endpoint": "/checkout",
                        "http_method": "POST",
                        "http_status_code": status,
                        "duration_ms": ms,
                    },
                )
            )
        assert (
            await client.post(
                "events/batch", json={"events": [*records, records[0]]}
            )
        ).status_code == 202
        stream = await redis.xreadgroup(GROUP_NAME, "test", {"events": ">"})
        # Reclaim can race a consumer that committed but has not acknowledged.
        await asyncio.gather(
            process_entry(redis, factory, stream[0][1]),
            process_entry(redis, factory, list(reversed(stream[0][1]))),
        )
        async with factory() as db:
            stored = await db.scalars(
                select(Event.idempotency_key).where(
                    Event.idempotency_key.like("request-%")
                )
            )
            assert list(stored) == ["request-3"]
        data = (await client.get("events/reports?period=24h")).json()
        assert (
            data["current"]["events"] == 1006
            and data["previous"]["events"] == 1
        ), data
        assert (
            data["current"]["requests"] == 3
            and data["current"]["client_errors"] == 1
        )
        assert (
            data["current"]["failures"] == 1
            and data["current"]["p95_ms"] == 2000
        )
        assert round(data["current"]["latency_percent"], 2) == 66.67
        overview = (await client.get("dashboard/overview")).json()
        assert overview["current"] == {
            "requests": 4,
            "failures": 1,
            "slow_requests": 1,
        }
        assert len(overview["trend"]) == 24
        assert sum(p["requests"] for p in overview["trend"]) == 3
        assert sum(p["failures"] for p in overview["trend"]) == 1
        burn = data["services"][0]["burn"]
        # The three eligible requests are one hour old.
        assert burn["success"]["state"] == "unknown"
        assert burn["success"]["rates"]["5"] is None
        assert round(burn["success"]["rates"]["360"], 2) == 333.33
        assert round(burn["latency"]["rates"]["360"], 2) == 6.67
        assert (
            len(data["trend"]) == 24
            and sum(x["error_count"] for x in data["trend"]) == 1001
        )
        assert (await client.get("events/reports?environment=staging")).json()[
            "current"
        ]["requests"] == 0
        assert len((await client.get("events/trends?period=7d")).json()) == 7
        assert (await client.get("events/stats")).json()["total_count"] == 1007
        async with factory.begin() as db:
            sample = await db.scalar(
                select(Event).where(Event.idempotency_key == "request-3")
            )
            assert (
                sample.span_id == "span1"
                and sample.event_type == "http.request.completed"
            )
            await db.delete(sample)
        data = (await client.get("events/reports?period=24h")).json()
        assert (
            data["current"]["requests"] == 2
            and data["current"]["success_percent"] == 100
        )
        await redis.aclose()
        print(
            "PASS: 1100 accepted, 100 retries deduplicated, 1 malformed discarded, 1000 grouped, 2 jobs delivered"
        )


if __name__ == "__main__":
    asyncio.run(main())
