from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from core.cache import get_cache
from core.database import get_db
from core.security import create_refresh_token
from main import app
from modules.telemetry.services.access_key_service import generate_access_key


@pytest.fixture
async def access_client(monkeypatch):
    db, cache = AsyncMock(), AsyncMock()
    monkeypatch.setattr(app.state.limiter, "enabled", False)
    monkeypatch.setitem(app.dependency_overrides, get_db, lambda: db)
    monkeypatch.setitem(app.dependency_overrides, get_cache, lambda: cache)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test/api/v1/"
    ) as client:
        yield client, db, cache


async def test_prefix_collision_and_mixed_batch(access_client):
    client, db, cache = access_client
    raw, _, digest = generate_access_key()
    workspace, first, second, denied = uuid4(), uuid4(), uuid4(), uuid4()
    db.execute.return_value = [
        (workspace, "f" * 64, denied),
        (workspace, digest, first),
        (workspace, digest, second),
    ]
    client.headers["X-API-Key"] = raw
    event = {
        "workspace_id": str(workspace),
        "service_id": str(first),
        "level": "info",
        "message": "check",
    }
    events = [event, dict(event, service_id=str(denied))]
    response = await client.post("events/batch", json={"events": events})
    assert response.status_code == 403
    cache.xadd_batch.assert_not_awaited()
    db.execute.assert_awaited_once()
    db.execute.reset_mock()
    cache.xadd_batch.return_value = ["1-1", "1-2"]
    events[1]["service_id"] = str(second)
    response = await client.post("events/batch", json={"events": events})
    assert response.status_code == 202
    db.execute.assert_awaited_once()
    cache.xadd_batch.assert_awaited_once()
    assert raw not in str(cache.xadd_batch.await_args)


async def test_auth_unavailable_fails_closed(access_client):
    client, db, cache = access_client
    raw, _, _ = generate_access_key()
    db.execute.side_effect = ConnectionError()
    response = await client.post(
        "events",
        headers={"X-API-Key": raw},
        json={
            "workspace_id": str(uuid4()),
            "service_id": str(uuid4()),
            "level": "info",
            "message": "check",
        },
    )
    assert response.status_code == 503
    assert response.json()["errors"][0]["code"] == "KEY_LOOKUP_UNAVAILABLE"
    cache.xadd.assert_not_awaited()


@pytest.mark.parametrize("path", ["users", "services", "access-keys"])
async def test_admin_writes_reject_refresh_tokens(access_client, path):
    client, db, _ = access_client

    db.begin = MagicMock(return_value=AsyncMock())
    token = create_refresh_token(uuid4())
    response = await client.request(
        "PATCH" if path == "services" else "DELETE",
        f"{path}/{uuid4()}",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 401
    db.delete.assert_not_awaited()


@pytest.mark.parametrize(
    "path",
    [
        "auth/me",
        "workspace",
        "events",
        "events/stats",
        "events/stream",
        "events/reports",
        "events/reports/annual?year=2025",
        "issues",
        "incidents",
        "services",
        "notifications",
        "http://test/v1/events/trends",
    ],
)
async def test_dashboard_requires_session(access_client, path):
    client, db, _ = access_client
    db.begin = MagicMock(return_value=AsyncMock())
    response = await client.get(path, headers={"X-API-Key": "sk_test"})
    assert response.status_code == 401
    db.execute.assert_not_awaited()
