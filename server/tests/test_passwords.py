from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from core.config import settings
from core.database import get_db
from core.security import (
    create_access_token,
    get_password_hash,
    verify_password,
)
from main import app
from modules.users import auth
from modules.users.models import User


@pytest.fixture
async def account(monkeypatch):
    db = AsyncMock()
    db.begin = MagicMock(return_value=AsyncMock())
    user = User(
        id=uuid4(),
        workspace_id=uuid4(),
        email="test@example.org",
        role="member",
        session_version=2,
        first_name="Sam",
        last_name="Lee",
    )
    db.scalar.return_value = user
    monkeypatch.setattr(settings, "APP_ENV", "local")
    monkeypatch.setattr(app.state.limiter, "enabled", False)
    monkeypatch.setitem(app.dependency_overrides, get_db, lambda: db)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test/api/v1/auth/"
    ) as client:
        yield client, db, user


async def test_password_recovery(account, monkeypatch):
    client, db, user = account
    send = MagicMock()
    monkeypatch.setattr(auth, "send_reset", send)
    result = await client.post("forgot-password", json={"email": user.email})
    assert result.status_code == 202
    token = send.call_args.args[1].split("#token=")[1]
    assert token not in result.text
    db.scalar.return_value = None
    unknown = await client.post(
        "forgot-password", json={"email": "unknown@example.org"}
    )
    assert result.json() == unknown.json()
    send.assert_called_once()
    db.scalar.return_value = user
    payload = {"new_password": "a different password", "token": token}
    for invalid in [
        create_access_token(user.id),
        auth.account_token(user, "verify_email"),
        "invalid",
    ]:
        assert (
            await client.post(
                "reset-password", json=dict(payload, token=invalid)
            )
        ).status_code == 400
    assert (
        await client.post(
            "reset-password", json=dict(payload, new_password="short")
        )
    ).status_code == 422
    assert (
        await client.post("reset-password", json=payload)
    ).status_code == 200
    assert user.session_version == 3
    assert verify_password(payload["new_password"], user.password)[0]
    query = db.scalar.call_args.args[0]
    assert "FOR UPDATE" in str(query)
    assert "users.session_version" in str(query.whereclause)
    assert "users.workspace_id" in str(query.whereclause)
    db.scalar.return_value = None
    assert (
        await client.post("reset-password", json=payload)
    ).status_code == 400


async def test_personal_settings(account):
    client, _db, user = account
    user.password = get_password_hash("original password")
    data = {"first_name": " Alex ", "last_name": "Lee"}
    assert (await client.patch("me", json=data)).status_code == 401
    client.headers["Authorization"] = "Bearer " + create_access_token(
        user.id, version=2
    )
    assert (
        await client.patch("me", json=dict(data, role="owner"))
    ).status_code == 422
    assert (await client.patch("me", json=data)).json()["first_name"] == "Alex"
    assert "password" not in (await client.get("me")).json()
    body = {"current_password": "incorrect", "new_password": "another password"}
    assert (await client.post("change-password", json=body)).status_code == 400
    assert user.session_version == 2
    body["current_password"] = "original password"
    assert (await client.post("change-password", json=body)).status_code == 200
    assert user.session_version == 3
    assert verify_password(body["new_password"], user.password)[0]


async def test_recovery_requires_delivery_outside_local(account, monkeypatch):
    client, db, user = account
    monkeypatch.setattr(settings, "APP_ENV", "production")
    monkeypatch.setattr(settings, "SMTP_HOST", None)
    assert (
        await client.post("forgot-password", json={"email": user.email})
    ).status_code == 503
    db.scalar.assert_not_awaited()


async def test_verification_preview_and_confirmation(account, monkeypatch):
    client, db, user = account
    monkeypatch.setattr(settings, "APP_ENV", "production")
    monkeypatch.setattr(
        settings, "FRONTEND_URL", "https://console.example.org/"
    )
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.example.org")
    monkeypatch.setattr(settings, "SMTP_FROM", "support@example.org")
    smtp = MagicMock()
    monkeypatch.setattr("core.mail.smtplib.SMTP", smtp)
    log = MagicMock()
    monkeypatch.setattr(auth, "logger", log)
    user.password = get_password_hash("verification test password")
    response = await client.post(
        "login",
        json={"email": user.email, "password": "verification test password"},
    )
    assert response.status_code == 403
    assert "API log" not in response.text
    smtp.assert_not_called()
    log.info.assert_called_once()
    assert log.info.call_args.args == ("email_verification",)
    preview = log.info.call_args.kwargs
    assert preview["delivery"] == "log"
    assert preview["recipient"] == user.email
    assert preview["sender"] == settings.SMTP_FROM
    assert preview["subject"] == "Verify Email Address"
    assert ">Verify Email Address</a>" in preview["html"]
    link = preview["link"]
    assert link.startswith("https://console.example.org/verify-email#token=")
    assert link not in response.text
    assert link in preview["text"]
    assert preview["html"].count(f'href="{link}"') == 2
    assert f">{link}</a>" in preview["html"]
    for part in ("text", "html"):
        assert "30 minutes" in preview[part]
    payload = {"token": link.split("#token=")[1]}
    assert user.email_verified_at is None
    assert (await client.post("verify-email", json=payload)).json() == {
        "verified": True
    }
    assert user.email_verified_at is not None
    query = db.scalar.call_args.args[0]
    assert "users.email_verified_at IS NULL" in str(query)
    assert "FOR UPDATE" in str(query)
    db.scalar.return_value = None
    assert (await client.post("verify-email", json=payload)).status_code == 400
    smtp.assert_not_called()


async def test_resend_only_previews_for_pending_accounts(account, monkeypatch):
    client, db, user = account
    preview = MagicMock()
    monkeypatch.setattr(auth, "log_verification", preview)
    user.password = get_password_hash("verification test password")
    login = await client.post(
        "login",
        json={"email": user.email, "password": "verification test password"},
    )
    assert login.status_code == 403
    data = login.json()["data"]
    assert data["email"] == user.email
    body = {"token": data["resend_token"]}
    preview.reset_mock()
    assert (await client.post("verify-email", json=body)).status_code == 400
    assert (
        await client.get(
            "me", headers={"Authorization": "Bearer " + body["token"]}
        )
    ).status_code == 401
    assert (
        await client.post("resend-verification", json={"email": user.email})
    ).status_code == 422
    assert (
        await client.post(
            "resend-verification",
            json={"token": auth.account_token(user, "verify_email")},
        )
    ).status_code == 403
    result = await client.post("resend-verification", json=body)
    assert result.status_code == 202
    assert result.json() == {"accepted": True}
    query = str(db.scalar.call_args.args[0].whereclause)
    for condition in (
        "users.workspace_id",
        "users.id =",
        "users.session_version",
        "users.is_active IS true",
        "users.email_verified_at IS NULL",
    ):
        assert condition in query
    db.scalar.return_value = None
    assert (
        await client.post("resend-verification", json=body)
    ).status_code == 403
    preview.assert_called_once_with(user)
