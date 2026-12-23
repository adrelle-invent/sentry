from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock
from uuid import UUID, uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from core.database import get_db
from main import app
from modules.telemetry.models.issue import Issue
from modules.users.auth import current_user, require_admin
from modules.users.enums import UserRole


@pytest.fixture
async def dashboard(monkeypatch):
    monkeypatch.setattr(app.state.limiter, "enabled", False)
    actor = MagicMock(id=uuid4(), role=UserRole.owner)
    monkeypatch.setitem(app.dependency_overrides, require_admin, lambda: actor)
    monkeypatch.setitem(app.dependency_overrides, current_user, lambda: actor)
    db = AsyncMock()
    db.begin = MagicMock(return_value=AsyncMock())
    result = MagicMock()
    db.execute.return_value = result
    monkeypatch.setitem(app.dependency_overrides, get_db, lambda: db)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test/api/v1/"
    ) as client:
        yield client, db, result


async def test_audit_list_and_pdf(dashboard):
    client, db, result = dashboard
    issue = Issue(
        id=uuid4(),
        title="Failed <request> & timeout",
        severity="critical",
        occurrence_count=3,
        last_seen_at=datetime.now(UTC),
        evidence={"sample_trace_id": "abc"},
    )
    result.scalars.return_value.all.return_value = [issue]
    filters = {
        "service_id": str(uuid4()),
        "severity": "CRI",
        "endpoint": "/orders",
        "category": "DI",
        "id": str(issue.id)[:6],
    }
    response = await client.get("issues", params=filters)
    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["severity"] == "CRI"
    assert item["evidence"] == {"attributes": {}, "request_ids": ["abc"]}
    assert item["recommendations"] == []
    assert item["observed_behavior"] == "3 occurrences."
    assert item["risk_score"] == 8.48
    listing = db.execute.call_args.args[0]
    for field in [
        "workspace_id",
        "service_id",
        "severity",
        "endpoint",
        "category",
        "issues.id",
    ]:
        assert field in str(listing.whereclause)
    pdf = await client.post("audit/export/pdf", json={"filters": filters})
    assert str(db.execute.call_args.args[0].whereclause) == str(
        listing.whereclause
    )
    assert pdf.status_code == 200
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.content.startswith(b"%PDF-")
    assert pdf.content.rstrip().endswith(b"%%EOF")


async def test_export_selection(dashboard):
    client, db, result = dashboard
    result.scalars.return_value.all.return_value = []
    response = await client.post(
        "audit/export/pdf", json={"issue_ids": [str(uuid4())]}
    )
    assert response.status_code == 404
    assert "issues.id IN" in str(db.execute.call_args.args[0].whereclause)
    invalid = await client.post("audit/export/pdf", json={"issue_ids": []})
    assert invalid.status_code == 422


async def test_workspace_lookup(dashboard):
    client, db, _ = dashboard
    db.scalar.return_value = uuid4()
    response = await client.get("workspace")
    assert response.json() == {"id": str(db.scalar.return_value)}
    db.scalar.return_value = None
    assert (await client.get("workspace")).status_code == 404


async def test_filtered_event_page(dashboard):
    client, db, _ = dashboard
    service = uuid4()
    events, count = MagicMock(), MagicMock()
    events.scalars.return_value.all.return_value = []
    count.scalar_one.return_value = 21
    db.execute.side_effect = [events, count]
    response = await client.get(
        "events",
        params={
            "page": 2,
            "size": 10,
            "level": "warn",
            "service_id": str(service),
        },
    )
    assert response.status_code == 200, response.text
    data = response.json()
    assert "page=3" in data["next"]
    assert "page=1" in data["prev"]
    for call in db.execute.call_args_list:
        stmt = call.args[0]
        assert "workspace_id" in str(stmt.whereclause)
        values = stmt.compile().params.values()
        assert service in values and "warn" in values


async def test_cursor_validation_and_bounded_read(dashboard):
    client, db, _ = dashboard
    for cursor in ("bad", "2026-01-01|" + str(uuid4())):
        assert (
            await client.get("events", params={"cursor": cursor})
        ).status_code == 422
    db.scalars.return_value = MagicMock()
    db.scalars.return_value.all.return_value = []
    response = await client.get(
        "events", params={"cursor": "start", "size": 10}
    )
    assert response.json() == {"items": [], "next_cursor": None}
    db.scalars.assert_awaited_once()
    db.execute.assert_not_awaited()


async def test_service_edit_and_delete_guard(dashboard):
    client, db, _ = dashboard
    service = MagicMock(
        id=uuid4(),
        workspace_id=uuid4(),
        slug="billing",
        environment="production",
        status="active",
        created_at=datetime.now(UTC),
    )
    service.name = "Billing"
    db.scalar.return_value = service
    path = f"services/{service.id}"
    response = await client.patch(
        path, json={"name": "Billing API", "status": "inactive"}
    )
    assert response.status_code == 200
    assert response.json()["name"] == "Billing API"
    assert response.json()["status"] == "inactive"
    assert "workspace_id" in str(db.scalar.call_args.args[0].whereclause)
    response = await client.patch(
        path, json={"success_target": 99.875, "latency_target": 97}
    )
    assert response.json()["success_target"] == 99.875
    assert response.json()["latency_target"] == 97
    response = await client.patch(path, json={"success_target": None})
    assert response.json()["success_target"] is None
    assert response.json()["latency_target"] == 97
    for value in (0, 100, 99.9999):
        response = await client.patch(path, json={"success_target": value})
        assert response.status_code == 422
    # Redis may still contain the first accepted batch for this service.
    assert (await client.delete(path)).status_code == 405
    db.delete.assert_not_awaited()


async def test_key_assignment_requires_workspace_services(dashboard):
    client, db, _ = dashboard
    key = MagicMock(
        id=uuid4(),
        workspace_id=uuid4(),
        key_prefix="sk_test",
        is_active=True,
        created_at=datetime.now(UTC),
    )
    key.name = "Pipeline"
    db.scalar.return_value = key
    service = MagicMock(id=uuid4())
    db.scalars.return_value = [service]
    path = f"access-keys/{key.id}"
    response = await client.patch(path, json={"service_ids": [str(service.id)]})
    assert response.status_code == 200
    assert response.json()["service_ids"] == [str(service.id)]
    assert (
        key.workspace_id
        in db.scalars.call_args.args[0].compile().params.values()
    )
    db.scalars.return_value = []
    response = await client.patch(path, json={"service_ids": [str(uuid4())]})
    assert response.status_code == 422
    assert key.services == [service]


async def test_user_update_and_delete(dashboard):
    client, db, result = dashboard
    user = MagicMock(
        id=uuid4(),
        workspace_id=uuid4(),
        email="old@example.org",
        email_verified_at=datetime.now(UTC),
        session_version=0,
        first_name="A",
        last_name="B",
        role="member",
        is_active=True,
        avatar_url="",
        created_at=datetime.now(UTC),
    )
    result.scalar_one_or_none.return_value = user
    path = f"users/{user.id}"
    for forbidden in (
        {"email": "new@example.org"},
        {"password": "another password"},
    ):
        rejected = await client.patch(path, json={**forbidden, "role": "admin"})
        assert rejected.status_code == 422
    assert user.role == "member"
    assert user.session_version == 0
    response = await client.patch(
        path, json={"first_name": "Alex", "role": "admin", "is_active": False}
    )
    assert response.status_code == 200
    assert response.json()["email"] == "old@example.org"
    assert response.json()["first_name"] == "Alex"
    assert user.session_version == 1
    assert response.json()["role"] == "admin"
    assert not response.json()["is_active"]
    assert (await client.delete(path)).status_code == 204
    db.delete.assert_awaited_once_with(user)


async def test_trend_paths_share_report(dashboard, monkeypatch):
    client, _, _ = dashboard
    points = [{"timestamp": "2026-12-15T00:00:00Z", "total_count": 23}]
    monkeypatch.setattr(
        "modules.telemetry.router.report",
        AsyncMock(return_value={"trend": points}),
    )
    for path in ("/api/v1/events/trends", "/v1/events/trends"):
        response = await client.get(f"http://test{path}")
        assert response.status_code == 200
        assert response.json() == points


async def test_event_is_read_only_even_for_owner(dashboard):
    client, db, _ = dashboard
    now = datetime.now(UTC)
    event = dict(
        id=uuid4(),
        workspace_id=uuid4(),
        service_id=uuid4(),
        level="info",
        message="Completed",
        created_at=now,
        occurred_at=now,
    )
    db.scalar.return_value = event
    path = f"events/{event['id']}"
    assert (await client.get(path)).status_code == 200
    for method in ("DELETE", "PUT", "PATCH"):
        assert (await client.request(method, path)).status_code == 405
    db.delete.assert_not_awaited()


async def test_empty_dashboard_overview(dashboard):
    client, db, result = dashboard
    result.mappings.return_value.all.return_value = []
    response = await client.get("dashboard/overview")
    assert response.status_code == 200
    assert response.json() == {
        "current": {"requests": 0, "failures": 0, "slow_requests": 0},
        "services": [],
        "evaluated_at": None,
        "trend": [],
        "incidents": [],
        "incident_count": 0,
        "issues": [],
    }
    for call in db.execute.await_args_list:
        assert "workspace_id" in str(call.args[0])


async def test_history_question_scope_and_provider_fallback(
    dashboard, monkeypatch
):
    from modules.telemetry.services import embeddings

    client, db, result = dashboard
    result.mappings.return_value = []
    body = {
        "year": 2025,
        "service_id": str(uuid4()),
        "query": "Have we seen gateway timeouts before?",
    }
    path = "events/reports/annual/search"
    monkeypatch.setattr(embeddings, "space", lambda: "test")
    embed = AsyncMock(return_value=[1.0] + [0.0] * 1535)
    monkeypatch.setattr(embeddings, "embed", embed)
    response = await client.post(path, json=body)
    assert response.json() == {"mode": "hybrid", "items": []}
    assert embed.await_args.args[1] == "gateway timeouts"
    stmt = db.execute.await_args.args[0]
    assert UUID(body["service_id"]) in stmt.compile().params.values()
    for field in (
        "issue_history.day",
        "events.occurred_at",
        "issues.workspace_id",
        "issues.embedding_space",
    ):
        assert field in str(stmt.whereclause)
    embed.side_effect = ValueError("invalid vector")
    fallback = await client.post(path, json=body)
    assert fallback.json()["mode"] == "keyword_fallback"
    invalid = await client.post(path, json={**body, "query": "   "})
    assert invalid.status_code == 422


async def test_history_bounds_are_checked_before_querying(dashboard):
    client, db, _ = dashboard
    path = "events/reports/history"
    for start, end in (
        ("2024-01-01", "2025-01-01"),
        ("2024-06-01", "2024-05-30"),
        ("2024-02-31", "2024-03-01"),
        ("2099-01-01", "2099-01-07"),
    ):
        response = await client.post(path, json={"start": start, "end": end})
        assert response.status_code == 422
    db.execute.assert_not_awaited()


async def test_history_includes_last_day_and_scopes_service(
    dashboard, monkeypatch
):
    from core.config import settings

    monkeypatch.setattr(settings, "HISTORY_AI_MODEL", None)
    client, db, result = dashboard
    result.mappings.return_value.one.return_value = {
        "requests": 100,
        "failures": 1,
        "fast": 90,
        "issues": [],
        "daily": [],
        "incidents": [],
    }
    sid = uuid4()
    body = {
        "start": "2024-01-01",
        "end": "2024-12-31",
        "intent": "summary",
        "service_id": str(sid),
    }
    response = await client.post("events/reports/history", json=body)
    assert response.status_code == 200
    assert response.json()["success_percent"] == 99
    assert response.json()["latency_percent"] == 90
    assert response.json()["summary"] is None
    _, params = db.execute.await_args.args
    assert params["sid"] == sid
    assert params["end"] == datetime(2025, 1, 1, tzinfo=UTC)
    assert params["end_day"] == params["end"].date()


async def test_history_ai_uses_only_aggregates_and_falls_back(monkeypatch):
    import httpx

    from modules.telemetry.services import history

    monkeypatch.setattr(history.settings, "HISTORY_AI_MODEL", "example")
    data = {
        "intent": "summary",
        "opened": 3,
        "recovered": 1,
        "requests": 100,
        "failures": 1,
        "success_percent": 99,
        "latency_percent": 95,
        "issue_count": 1,
        "occurrences": 5,
        "issues": [{"title": "private text"}],
    }
    post = AsyncMock(
        return_value=httpx.Response(
            200,
            request=httpx.Request("POST", "https://example.invalid"),
            json={
                "choices": [{"message": {"content": "Three incidents opened."}}]
            },
        )
    )
    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    assert await history.summarize_history(data) == "Three incidents opened."
    assert "private text" not in str(post.await_args.kwargs["json"])
    post.side_effect = httpx.TimeoutException("unavailable")
    assert await history.summarize_history(data) is None


def test_checkout_assessment_separates_demo_copy_from_observations():
    from modules.telemetry.audit import audit_item
    from scripts.seed_demo import DEMO_ANALYSIS

    issue = Issue(
        id=uuid4(),
        title="Payment gateway timed out",
        occurrence_count=45,
        evidence={"attributes": {"http_status_code": 503, "duration_ms": 853}},
        last_seen_at=datetime.now(UTC),
        **DEMO_ANALYSIS["/checkout"].model_dump(),
    )
    item = audit_item(issue)
    assert "Demo analysis" not in item["scenario"]
    issue.scenario = "Demo analysis · " + issue.scenario
    assert audit_item(issue)["scenario"] == item["scenario"]
    assert (
        item["observed_behavior"]
        == "45 occurrences. The latest request returned HTTP 503 after 853 ms."
    )
    issue.occurrence_count = 1
    issue.evidence = {
        "attributes": {"http_status_code": 503, "duration_ms": "unknown"}
    }
    assert (
        audit_item(issue)["observed_behavior"]
        == "1 occurrence. The latest request returned HTTP 503."
    )
    issue.evidence = {}
    assert audit_item(issue)["observed_behavior"] == "1 occurrence."
