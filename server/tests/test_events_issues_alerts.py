import uuid
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import ASGITransport, AsyncClient

from core.cache import get_cache
from main import app
from modules.telemetry.enums import EventLevel
from modules.telemetry.issue_auditor import ISSUE_AUDIT_INTERVAL_SEC
from modules.telemetry.models.event import Event
from modules.telemetry.services.access_key_service import ProducerScope
from modules.telemetry.services.alert_service import (
    AlertPayload,
    AlertService,
    LogAlertChannel,
    TwilioAlertChannel,
    build_default_alert_channel,
)
from modules.telemetry.services.issue_service import (
    IssueService,
    compute_fingerprint,
)
from modules.tenancy.deps import get_current_access_key


@pytest.mark.asyncio
async def test_create_single_and_batch_events_routes():
    fake_cache = AsyncMock()
    fake_cache.xadd.return_value = "1700000000-0"
    fake_cache.xadd_batch.return_value = ["1700000000-1", "1700000000-2"]

    app.dependency_overrides[get_cache] = lambda: fake_cache
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            payload = {
                "workspace_id": str(uuid.uuid4()),
                "service_id": str(uuid.uuid4()),
                "level": "error",
                "message": "Database timeout",
                "attributes": {},
            }
            producer = ProducerScope(
                uuid.UUID(payload["workspace_id"]),
                frozenset([uuid.UUID(payload["service_id"])]),
            )
            app.dependency_overrides[get_current_access_key] = lambda: producer
            single_resp = await client.post("/api/v1/events", json=payload)
            assert single_resp.status_code == 202
            assert single_resp.json() == {
                "status": "success",
                "queue_id": "1700000000-0",
            }
            fake_cache.xadd.assert_awaited_once()

            batch_resp = await client.post(
                "/api/v1/events/batch",
                json={"events": [payload, payload]},
            )
            assert batch_resp.status_code == 202
            assert batch_resp.json() == {
                "status": "success",
                "accepted_count": 2,
                "queue_ids": ["1700000000-1", "1700000000-2"],
            }
            fake_cache.xadd_batch.assert_awaited_once()

            empty_resp = await client.post(
                "/api/v1/events/batch", json={"events": []}
            )
            assert empty_resp.status_code == 422
    finally:
        app.dependency_overrides.clear()


def test_compute_fingerprint_normalizes_ids_and_numbers():
    svc_id = uuid.uuid4()
    fp1 = compute_fingerprint(
        svc_id,
        "error",
        "User 123 failed on 550e8400-e29b-41d4-a716-446655440000",
        endpoint="/api/v1/users",
        method="post",
    )
    fp2 = compute_fingerprint(
        svc_id,
        "error",
        "User 999 failed on 11111111-2222-3333-4444-555555555555",
        endpoint="/api/v1/users",
        method="POST",
    )
    assert fp1 == fp2


def test_issue_worker_polls_when_idle():
    assert ISSUE_AUDIT_INTERVAL_SEC == 2


@pytest.mark.asyncio
async def test_issue_service_audit_creates_issue_and_queues_alert():
    ws_id = uuid.uuid4()
    svc_id = uuid.uuid4()
    ev = Event(
        id=uuid.uuid4(),
        workspace_id=ws_id,
        service_id=svc_id,
        idempotency_key="k1",
        level=EventLevel.fatal,
        message="Out of memory",
        attributes={"http_endpoint": "/checkout", "http_method": "POST"},
        created_at=datetime.now(UTC),
    )

    events_res = MagicMock()
    events_res.scalars.return_value.all.return_value = [ev]

    db = AsyncMock()
    numbers = MagicMock()
    numbers.all.return_value = [(svc_id, 4)]
    db.execute.side_effect = [events_res, None, numbers]
    db.scalars.return_value = []
    db.add = MagicMock()
    service = IssueService()

    summary = await service.audit_unassigned_events(db)

    assert summary == {
        "audited_events": 1,
        "created_issues": 1,
        "updated_issues": 0,
        "alerts_queued": 1,
    }
    added_issue = db.add.call_args_list[0].args[0]
    alert = db.add.call_args_list[1].args[0]
    assert alert.event_type == "issue.alert" and alert.payload[
        "issue_id"
    ] == str(added_issue.id)
    assert added_issue.issue_number == 5
    assert added_issue.severity == "critical"
    assert ev.issue is added_issue
    assert added_issue.risk_score == 8


@pytest.mark.asyncio
async def test_alert_service_defaults_to_log_and_supports_twilio(monkeypatch):
    assert isinstance(build_default_alert_channel(), LogAlertChannel)

    twilio = TwilioAlertChannel(
        account_sid="AC123",
        auth_token="secret",
        from_number="+15550001111",
        default_to_number="+15550002222",
    )
    alert = AlertPayload(
        workspace_id=uuid.uuid4(),
        service_id=uuid.uuid4(),
        issue_id=uuid.uuid4(),
        issue_number=7,
        title="Fatal crash",
        severity="critical",
        occurrence_count=12,
    )

    mock_response = SimpleNamespace(
        raise_for_status=lambda: None,
        json=lambda: {"sid": "SM999", "status": "queued"},
    )
    mock_client = AsyncMock()
    mock_client.post = AsyncMock(return_value=mock_response)
    mock_cm = MagicMock()
    mock_cm.__aenter__ = AsyncMock(return_value=mock_client)
    mock_cm.__aexit__ = AsyncMock(return_value=False)

    monkeypatch.setattr(
        "modules.telemetry.services.alert_service.httpx.AsyncClient",
        lambda timeout=10.0: mock_cm,
    )

    result = await AlertService(channel=twilio).notify_issue(alert)
    assert result.channel == "twilio"
    assert result.status == "queued"
    assert result.provider_sid == "SM999"
    mock_client.post.assert_awaited_once()


@pytest.mark.asyncio
async def test_security_headers_and_request_size_limit():
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        resp = await client.get("/healthz")
        assert resp.status_code == 200
        assert resp.headers["X-Content-Type-Options"] == "nosniff"
        assert resp.headers["X-Frame-Options"] == "DENY"
        assert (
            resp.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"
        )

        oversized = await client.post(
            "/api/v1/events",
            content=b"{}",
            headers={"Content-Length": str(2 * 1024 * 1024)},
        )
        assert oversized.status_code == 413
