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
from main import app
from modules.telemetry.issue_auditor import run_issue_audit_once
from modules.telemetry.models.event import Event
from modules.telemetry.models.issue import Issue
from modules.telemetry.models.outbox import OutboxEvent
from modules.telemetry.models.service import Service
from modules.telemetry.outbox_worker import dispatch_once
from modules.telemetry.services.analysis import Analysis
from modules.telemetry.worker import (
    GROUP_NAME,
    ensure_consumer_group,
    process_entry,
)
from modules.tenancy.models import Workspace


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
        assert (await client.get("events/reliability")).json()[
            "percent"
        ] is None
        for batch in range(11):
            start = (batch % 10) * 100
            rows = [
                dict(base, message=f"Timeout {i}", idempotency_key=f"test-{i}")
                for i in range(start, start + 100)
            ]
            r = await client.post("events/batch", json={"events": rows})
            assert r.status_code == 202, r.text
        r = await client.post("events", json=dict(base, message="full"))
        assert r.status_code == 503, r.text
        for _ in range(7):
            assert (
                await client.post("events/batch", json={"events": rows})
            ).status_code == 503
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
                == 2
            )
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
        await process_entry(redis, factory, stream[0][1])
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
