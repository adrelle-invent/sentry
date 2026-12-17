import json
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock, MagicMock
from uuid import UUID, uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from redis.exceptions import ConnectionError as RedisConnectionError
from sqlalchemy.exc import DataError, IntegrityError, OperationalError

from core.cache import get_cache
from main import app
from modules.telemetry.services.access_key_service import ProducerScope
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
async def ingestion(event, monkeypatch):
    scope = ProducerScope(
        UUID(event["workspace_id"]), frozenset([UUID(event["service_id"])])
    )
    cache = AsyncMock()
    monkeypatch.setitem(
        app.dependency_overrides, get_current_access_key, lambda: scope
    )
    monkeypatch.setitem(app.dependency_overrides, get_cache, lambda: cache)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test/api/v1/"
    ) as client:
        yield client, cache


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
    rows = db.execute.await_args.args[1]
    assert [row["idempotency_key"] for row in rows] == ["retry-me"]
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
    stored = []

    async def execute(statement, rows=None):
        if rows is None:
            return pairs
        if any(row["idempotency_key"] == "retry-me" for row in rows):
            raise DataError("INSERT", {}, Exception())
        stored.extend(row["idempotency_key"] for row in rows)

    db.execute.side_effect = execute
    redis = AsyncMock()
    await process_entry(
        redis,
        factory,
        [("1", entry(event)), ("2", entry(dict(event, idempotency_key="2")))],
    )
    assert stored == ["2"]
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


async def test_ingestion_receipts(ingestion, event):
    client, cache = ingestion
    cache.xadd.return_value = "1-0"
    cache.xadd_batch.return_value = ["1-1", "1-2"]
    single = await client.post("events", json=event)
    assert single.status_code == 202
    assert single.json() == {"status": "success", "queue_id": "1-0"}
    batch = await client.post("events/batch", json={"events": [event, event]})
    assert batch.status_code == 202
    assert batch.json() == {
        "status": "success",
        "accepted_count": 2,
        "queue_ids": ["1-1", "1-2"],
    }
    cache.xadd.assert_awaited_once()
    cache.xadd_batch.assert_awaited_once()


@pytest.mark.parametrize(
    "failure", [None, RedisConnectionError("offline")], ids=["full", "offline"]
)
async def test_queue_unavailable(ingestion, event, failure):
    client, cache = ingestion
    cache.xadd.side_effect = cache.xadd_batch.side_effect = failure
    cache.xadd.return_value = None
    cache.xadd_batch.return_value = []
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
        None,
        {"issue_id": str(uuid4())},
        {"attributes": {"method": 42}},
        {"message": " "},
        {"message": "bad\0log"},
    ],
)
async def test_validate_before_enqueue(ingestion, event, bad):
    client, cache = ingestion
    events = [] if bad is None else [event, event | bad]
    response = await client.post("events/batch", json={"events": events})
    assert response.status_code == 422
    cache.xadd_batch.assert_not_called()


async def test_integrity_failure_keeps_delivery_pending(store, event):
    db, factory = store
    db.execute.side_effect = [
        db.execute.return_value,
        IntegrityError("INSERT", {}, Exception()),
    ]
    redis = AsyncMock()
    with pytest.raises(IntegrityError):
        await process_entry(redis, factory, [("1", entry(event))])
    redis.execute_command.assert_not_awaited()


async def test_partial_receipt_cannot_confirm_a_batch(ingestion, event):
    client, cache = ingestion
    cache.xadd_batch.return_value = ["1-0"]
    response = await client.post(
        "events/batch",
        json={"events": [event, dict(event, idempotency_key="second")]},
    )
    assert response.status_code == 503
    assert response.json()["errors"][0]["code"] == "QUEUE_UNAVAILABLE"
