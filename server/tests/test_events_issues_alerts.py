import json
import uuid
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import ASGITransport, AsyncClient

from core.config import settings
from main import app
from modules.telemetry.enums import EventLevel
from modules.telemetry.models.event import Event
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
    priority_score,
)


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


def test_issue_priority():
    assert priority_score("medium", 1) == 5
    assert priority_score("critical", 100000) == 10
    assert priority_score(None, 1) is None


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
    locked = MagicMock()
    locked.all.return_value = [(svc_id, "Checkout")]
    db.execute.side_effect = [events_res, locked, numbers]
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
    job = db.add.call_args_list[1].args[0]
    assert job.event_type == "notification.transition"
    assert job.payload["kind"] == "new_issue"
    assert job.payload["issue_id"] == str(added_issue.id)
    alert = db.add.call_args_list[2].args[0]
    assert alert.event_type == "issue.alert" and alert.payload[
        "issue_id"
    ] == str(added_issue.id)
    assert added_issue.issue_number == 5
    assert added_issue.severity == "critical"
    assert ev.issue is added_issue
    assert added_issue.risk_score == 8


async def test_alert_service_defaults_to_log_and_supports_twilio(monkeypatch):
    monkeypatch.setattr(settings, "TWILIO_ACCOUNT_SID", None)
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
