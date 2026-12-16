import json
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock, MagicMock
from uuid import UUID, uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from redis.exceptions import ConnectionError as RedisConnectionError
from sqlalchemy.exc import DataError, OperationalError

from core.cache import get_cache
from main import app
from modules.telemetry.router import reliability
from modules.telemetry.services.access_key_service import ProducerScope
from modules.telemetry.services.issue_service import priority_score
from modules.telemetry.worker import (
    GROUP_NAME,
    STREAM_KEY,
    process_entry,
    reclaim_pending_entries,
)
from modules.tenancy.deps import get_current_access_key


@pytest.fixture
def event():
    return {
        "workspace_id": str(uuid4()),
        "service_id": str(uuid4()),
        "message": "Timeout",
        "level": "error",
        "attributes": {},
        "idempotency_key": "retry-me",
    }


@pytest.fixture
def producer(event, monkeypatch):
    scope = ProducerScope(
        UUID(event["workspace_id"]), frozenset([UUID(event["service_id"])])
    )
    monkeypatch.setitem(
        app.dependency_overrides, get_current_access_key, lambda: scope
    )
    return scope


@pytest.fixture
def store(event):

    db = AsyncMock()
    db.begin = MagicMock(return_value=AsyncMock())
    db.begin_nested = MagicMock(side_effect=AsyncMock)
    pairs = MagicMock()
    pairs.all.return_value = [
        (UUID(event["workspace_id"]), UUID(event["service_id"]))
    ]
    db.execute.return_value = pairs

    @asynccontextmanager
    async def factory():
        yield db

    return db, factory


def entry(event):
    return {"payload": json.dumps(event)}


async def test_bad_entries_do_not_block_valid_siblings(store, event):
    db, factory = store
    redis = AsyncMock()
    await process_entry(
        redis,
        factory,
        [
            ("1", {}),
            ("2", {"payload": "{"}),
            ("3", entry(event)),
            ("4", entry(dict(event, attributes={"method": 2}))),
        ],
    )
    assert db.execute.await_count == 2
    stmt = db.execute.call_args.args[0]
    assert "ON CONFLICT (workspace_id, idempotency_key) DO NOTHING" in str(stmt)
    redis.execute_command.assert_awaited_once_with(
        "XACKDEL", STREAM_KEY, GROUP_NAME, "ACKED", "IDS", 4, "1", "2", "3", "4"
    )


async def test_db_down_does_not_ack(store, event):
    db, factory = store
    db.execute.side_effect = OperationalError("INSERT", {}, Exception())
    redis = AsyncMock()
    with pytest.raises(OperationalError):
        await process_entry(redis, factory, [("1", entry(event))])
    redis.execute_command.assert_not_awaited()


async def test_commit_failure_does_not_ack(store, event):
    db, factory = store
    db.begin.return_value.__aexit__.side_effect = RuntimeError("commit failed")
    redis = AsyncMock()
    with pytest.raises(RuntimeError):
        await process_entry(redis, factory, [("1", entry(event))])
    redis.execute_command.assert_not_awaited()


async def test_data_error_isolates_bad_row(store, event):
    db, factory = store
    pairs = db.execute.return_value
    bad = DataError("INSERT", {}, Exception())
    db.execute.side_effect = [pairs, bad, pairs, bad, pairs, None]
    redis = AsyncMock()
    await process_entry(
        redis,
        factory,
        [("1", entry(event)), ("2", entry(dict(event, idempotency_key="2")))],
    )
    assert db.execute.await_count == 6
    redis.execute_command.assert_awaited_once()


async def test_invalid_workspace_service_skipped(store, event):
    db, factory = store
    redis = AsyncMock()
    await process_entry(
        redis, factory, [("1", entry(dict(event, workspace_id=str(uuid4()))))]
    )
    assert db.execute.await_count == 1
    redis.execute_command.assert_awaited_once()


async def test_reclaim_advances_across_empty_page(store, event):
    _, factory = store
    redis = AsyncMock()
    redis.xautoclaim.side_effect = [
        ("9-0", [], []),
        ("0-0", [("10-0", entry(event))], []),
    ]
    await reclaim_pending_entries(redis, factory)
    assert redis.xautoclaim.await_count == 2
    redis.execute_command.assert_awaited_once()


@pytest.mark.parametrize("failure", [None, RedisConnectionError("offline")])
async def test_redis_failure_503(event, failure, monkeypatch, producer):
    cache = AsyncMock()
    cache.xadd.side_effect = cache.xadd_batch.side_effect = failure
    cache.xadd.return_value = None
    cache.xadd_batch.return_value = []
    monkeypatch.setitem(app.dependency_overrides, get_cache, lambda: cache)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test/api/v1/"
    ) as client:
        for route, body in [
            ("events", event),
            ("events/batch", {"events": [event]}),
        ]:
            response = await client.post(route, json=body)
            assert response.status_code == 503
            assert response.json()["errors"][0]["code"] == "QUEUE_UNAVAILABLE"


@pytest.mark.parametrize(
    "bad",
    [
        {"issue_id": str(uuid4())},
        {"attributes": {"method": 42}},
        {"message": " "},
        {"message": "bad\0log"},
    ],
)
async def test_validate_before_enqueue(event, bad, monkeypatch, producer):
    cache = AsyncMock()
    monkeypatch.setitem(app.dependency_overrides, get_cache, lambda: cache)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test/api/v1/"
    ) as client:
        response = await client.post(
            "events/batch", json={"events": [event, {**event, **bad}]}
        )
        assert response.status_code == 422
        cache.xadd_batch.assert_not_called()


def test_metrics():
    assert priority_score("medium", 1) == 5
    assert priority_score("critical", 100000) == 10
    assert priority_score(None, 1) is None
    assert reliability(0, 0)["percent"] is None
    assert reliability(0, 0)["meets_target"] is None
    assert reliability(100, 1)["percent"] == 99


async def test_chat_adapter_validates_structured_response(monkeypatch):
    from pydantic import ValidationError

    from modules.telemetry.services.analysis import ChatAnalyzer

    output = {
        "category": "FH",
        "scenario": "Timed out",
        "root_cause": "Possibly saturated",
        "business_impact": "Possible checkout delay",
        "recommendations": ["Check request latency"],
    }
    response = MagicMock()
    response.json.return_value = {
        "choices": [{"message": {"content": json.dumps(output)}}]
    }
    client = AsyncMock()
    client.post.return_value = response
    client.__aenter__.return_value = client
    monkeypatch.setattr(
        "modules.telemetry.services.analysis.httpx.AsyncClient",
        lambda **_: client,
    )
    analyzer = ChatAnalyzer(
        "https://provider.example/v1/", "test-model", "test-key"
    )
    result = await analyzer.analyze({"title": "example"})
    assert result.recommendations == output["recommendations"]
    assert (
        client.post.call_args.args[0]
        == "https://provider.example/v1/chat/completions"
    )
    assert client.post.call_args.kwargs["json"]["model"] == "test-model"
    response.json.return_value = {"choices": [{"message": {"content": "{}"}}]}
    with pytest.raises(ValidationError):
        await analyzer.analyze({"title": "example"})
