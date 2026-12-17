from collections import Counter
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from redis import RedisError
from sqlalchemy.exc import SQLAlchemyError

from core.cache import Cache, get_cache
from core.database import get_db
from main import app
from modules.telemetry import heartbeat
from modules.telemetry.incident_worker import completed_through
from modules.telemetry.models.incident import Evaluation, Incident
from modules.telemetry.models.outbox import OutboxStatus
from modules.telemetry.models.service import Service
from modules.telemetry.services import incidents
from modules.users.auth import require_admin


@pytest.fixture
async def dependencies(monkeypatch):
    db, redis = AsyncMock(), AsyncMock()
    monkeypatch.setattr(app.state.limiter, "enabled", False)
    monkeypatch.setitem(app.dependency_overrides, get_db, lambda: db)
    monkeypatch.setitem(
        app.dependency_overrides, get_cache, lambda: Cache(redis)
    )
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        yield client, db, redis


async def test_liveness_is_independent_of_readiness(dependencies, monkeypatch):
    client, db, redis = dependencies
    limiter = app.state.limiter
    monkeypatch.setattr(limiter, "enabled", True)
    hit = MagicMock(return_value=False)
    monkeypatch.setattr(limiter.limiter, "hit", hit)
    redis.eval.return_value = 1
    assert (await client.get("/readyz")).status_code == 200
    redis.eval.return_value = 0
    assert (await client.get("/readyz")).status_code == 503
    redis.eval.side_effect = RedisError()
    assert (await client.get("/readyz")).status_code == 503
    db.scalar.side_effect = SQLAlchemyError()
    assert (await client.get("/readyz")).status_code == 503
    live = await client.get("/healthz")
    assert live.status_code == 200
    assert live.json() == {"status": "healthy"}
    hit.assert_not_called()


async def test_pipeline_requires_admin_and_reports_age(
    dependencies, monkeypatch
):
    client, db, redis = dependencies
    db.begin = MagicMock(return_value=AsyncMock())
    assert (await client.get("/api/v1/pipeline")).status_code == 401
    redis.eval.assert_not_awaited()
    monkeypatch.setitem(
        app.dependency_overrides, require_admin, lambda: object()
    )
    old = datetime.now(UTC) - timedelta(seconds=90)
    redis.mget.return_value = ["1", None, "1", "1", None]
    redis.eval.return_value = [5, f"{int(old.timestamp() * 1000)}-1"]
    db.scalar.side_effect = [None, old]
    db.execute.return_value = [(OutboxStatus.pending, 2, old)]
    data = (await client.get("/api/v1/pipeline")).json()
    assert data["workers"]["events_consumer"]
    assert not data["workers"]["issue_auditor"]
    assert data["global_stream_depth"] == 5
    assert data["oldest_queued_seconds"] >= 90
    assert data["oldest_unaudited_error_seconds"] is None
    assert data["last_evaluation_seconds_ago"] >= 90
    assert data["outbox"]["pending"]["overdue_seconds"] >= 90
    redis.eval.side_effect = RedisError()
    assert (await client.get("/api/v1/pipeline")).status_code == 503


def test_uncommitted_queue_head_holds_back_incomplete_minute():
    end = datetime(2026, 1, 1, 13, tzinfo=UTC)
    assert completed_through(end, None) == end
    assert completed_through(end, int(end.timestamp() * 1000) + 1000) == end
    assert completed_through(
        end, int(end.timestamp() * 1000) - 1
    ) == end - timedelta(minutes=1)


async def test_catchup_is_bounded_and_duplicate_ticks_are_ignored(monkeypatch):
    wid = uuid4()
    db = AsyncMock()
    end = datetime(2026, 1, 1, 13, tzinfo=UTC)
    cursor = Evaluation(workspace_id=wid, evaluated_at=end - timedelta(hours=1))
    db.get.return_value = cursor
    minute = AsyncMock()
    monkeypatch.setattr(incidents, "evaluate_minute", minute)
    await incidents.evaluate(db, wid, end)
    await incidents.evaluate(db, wid, end)
    assert minute.await_count == 5
    assert [c.args[2] for c in minute.await_args_list] == [
        end - timedelta(minutes=i) for i in range(4, -1, -1)
    ]
    assert [c.args[3] for c in minute.await_args_list] == [
        False,
        True,
        True,
        True,
        True,
    ]
    assert cursor.evaluated_at == end


def test_gap_breaks_recovery_even_if_next_minute_is_healthy():
    active = Incident(target=Decimal("99.9"), healthy_checks=4, timeline=[])
    windows = {1: Counter(requests=20), 5: Counter(requests=100)}
    end = datetime(2026, 1, 1, 13, tzinfo=UTC)
    change = incidents.transition(
        active, Service(), "success", windows, end, consecutive=False
    )
    assert change is None
    assert active.resolved_at is None
    assert active.healthy_checks == 1


async def test_local_worker_progress_survives_redis_outage(
    monkeypatch, tmp_path
):
    marker = tmp_path / "progress"
    client = AsyncMock()
    client.set.side_effect = [RedisError("offline"), True]
    monkeypatch.setattr(heartbeat, "MARKER", marker)
    monkeypatch.setattr(heartbeat, "redis", client)
    monkeypatch.setattr(heartbeat, "_last", -float("inf"))
    clock = iter([0, 1, 60])
    monkeypatch.setattr(heartbeat, "monotonic", lambda: next(clock))

    await heartbeat.heartbeat("events_consumer")
    assert marker.exists()
    await heartbeat.heartbeat("events_consumer")
    client.set.assert_awaited_once()
    await heartbeat.heartbeat("events_consumer")
    assert client.set.await_count == 2
    client.set.assert_awaited_with(
        "worker:alive:events_consumer", "1", ex=heartbeat.TTL
    )
