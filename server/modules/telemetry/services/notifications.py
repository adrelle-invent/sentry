"""Fan out small transition summaries without copying raw telemetry."""

import asyncio
from datetime import UTC, datetime
from email.message import EmailMessage
from uuid import UUID

from pydantic import BaseModel, ConfigDict, StrictBool
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from core.config import settings
from core.mail import deliver
from modules.telemetry.models.outbox import OutboxEvent, OutboxStatus
from modules.telemetry.services.inbox_stream import notify
from modules.users.models import User


class Channels(BaseModel):
    model_config = ConfigDict(extra="forbid")
    in_app: StrictBool = True
    email: StrictBool = False


class Preferences(BaseModel):
    model_config = ConfigDict(extra="forbid")
    degradation: Channels = Channels(email=True)
    recovery: Channels = Channels()
    new_issue: Channels = Channels()
    regression: Channels = Channels()


def configured():
    return bool(settings.SMTP_HOST and settings.SMTP_FROM)


def enqueue(
    db,
    workspace_id: UUID,
    transition: str,
    kind: str,
    message: str,
    *,
    issue_id: UUID | None = None,
    incident_id: UUID | None = None,
):
    payload = {"kind": kind, "message": message}
    if issue_id:
        payload["issue_id"] = str(issue_id)
    if incident_id:
        payload["incident_id"] = str(incident_id)
    db.add(
        OutboxEvent(
            workspace_id=workspace_id,
            event_type="notification.transition",
            delivery_key=transition,
            payload=payload,
        )
    )


async def fanout(factory, job):
    recipients = []
    async with factory.begin() as db:
        users = await db.execute(
            select(User.id, User.notification_preferences).where(
                User.workspace_id == job.workspace_id,
                User.is_active.is_(True),
                User.email_verified_at.is_not(None),
                User.created_at <= job.created_at,
            )
        )
        rows = []
        for uid, preferences in users:
            channels = Preferences.model_validate(
                preferences or {}
            ).model_dump()[job.payload["kind"]]
            for channel, enabled in channels.items():
                if not enabled or (channel == "email" and not configured()):
                    continue
                inbox = channel == "in_app"
                if inbox:
                    recipients.append(uid)
                rows.append(
                    dict(
                        workspace_id=job.workspace_id,
                        recipient_id=uid,
                        event_type=f"notification.{channel}",
                        delivery_key=f"{job.delivery_key}:{uid}:{channel}",
                        payload=job.payload,
                        created_at=job.created_at,
                        status=OutboxStatus.published
                        if inbox
                        else OutboxStatus.pending,
                        published_at=datetime.now(UTC) if inbox else None,
                    )
                )
                if len(rows) >= 500:
                    await save(db, rows)
                    rows.clear()
        if rows:
            await save(db, rows)
    await notify(job.workspace_id, recipients)


async def save(db, rows):
    await db.execute(
        insert(OutboxEvent)
        .values(rows)
        .on_conflict_do_nothing(index_elements=["delivery_key"])
    )


def send_email(address, job):
    if not configured():
        raise RuntimeError("SMTP unavailable")
    message = EmailMessage()
    message["From"] = settings.SMTP_FROM
    message["To"] = address
    message["Subject"] = f"Reliability alert · {job.payload['kind']}"
    message["Message-ID"] = (
        f"<{job.id}@{settings.SMTP_FROM.rsplit('@', 1)[-1]}>"
    )
    message.set_content(job.payload["message"])
    deliver(message)


async def email(factory, job):
    async with factory() as db:
        user = await db.scalar(
            select(User).where(
                User.id == job.recipient_id,
                User.workspace_id == job.workspace_id,
                User.is_active.is_(True),
                User.email_verified_at.is_not(None),
            )
        )
        if not user:
            return
        preferences = Preferences.model_validate(
            user.notification_preferences or {}
        )
        if not preferences.model_dump()[job.payload["kind"]]["email"]:
            return
        address = user.email
    await asyncio.to_thread(send_email, address, job)
