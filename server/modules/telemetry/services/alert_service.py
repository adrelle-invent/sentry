from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

import httpx

from core.config import settings
from core.logger import get_logger

logger = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class AlertPayload:
    workspace_id: UUID
    service_id: UUID
    issue_id: UUID
    issue_number: int
    title: str
    severity: str
    occurrence_count: int
    recipient: str | None = None

    def format_message(self) -> str:
        return (
            f"[{self.severity.upper()}] Issue #{self.issue_number}: "
            f"{self.title} (occurrences={self.occurrence_count})"
        )


@dataclass(frozen=True, slots=True)
class AlertDeliveryResult:
    channel: str
    status: str
    provider_sid: str | None = None


class AlertChannel(Protocol):
    async def send(self, alert: AlertPayload) -> AlertDeliveryResult: ...


class LogAlertChannel:
    """Temporary alert channel emitting structured logs until Twilio is enabled."""

    async def send(self, alert: AlertPayload) -> AlertDeliveryResult:
        logger.warning(
            "alert_dispatched",
            channel="log",
            workspace_id=str(alert.workspace_id),
            service_id=str(alert.service_id),
            issue_id=str(alert.issue_id),
            issue_number=alert.issue_number,
            severity=alert.severity,
            occurrence_count=alert.occurrence_count,
            message=alert.format_message(),
        )
        return AlertDeliveryResult(channel="log", status="sent")


class TwilioAlertChannel:
    """Twilio SMS alert channel ready for production credentials."""

    def __init__(
        self,
        account_sid: str,
        auth_token: str,
        from_number: str,
        default_to_number: str | None = None,
    ) -> None:
        self.account_sid = account_sid
        self.auth_token = auth_token
        self.from_number = from_number
        self.default_to_number = default_to_number

    async def send(self, alert: AlertPayload) -> AlertDeliveryResult:
        to_number = alert.recipient or self.default_to_number
        if not to_number:
            raise ValueError("Twilio recipient phone number is required")

        url = (
            f"https://api.twilio.com/2010-04-01/Accounts/"
            f"{self.account_sid}/Messages.json"
        )
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(
                url,
                auth=(self.account_sid, self.auth_token),
                data={
                    "From": self.from_number,
                    "To": to_number,
                    "Body": alert.format_message(),
                },
            )
            response.raise_for_status()
            payload = response.json()

        return AlertDeliveryResult(
            channel="twilio",
            status=str(payload.get("status", "queued")),
            provider_sid=payload.get("sid"),
        )


def build_default_alert_channel() -> AlertChannel:
    if (
        settings.TWILIO_ACCOUNT_SID
        and settings.TWILIO_AUTH_TOKEN is not None
        and settings.TWILIO_FROM_NUMBER
    ):
        return TwilioAlertChannel(
            account_sid=settings.TWILIO_ACCOUNT_SID,
            auth_token=settings.TWILIO_AUTH_TOKEN.get_secret_value(),
            from_number=settings.TWILIO_FROM_NUMBER,
            default_to_number=settings.TWILIO_TO_NUMBER,
        )
    return LogAlertChannel()


class AlertService:
    def __init__(self, channel: AlertChannel | None = None) -> None:
        self.channel = channel or build_default_alert_channel()

    async def notify_issue(self, alert: AlertPayload) -> AlertDeliveryResult:
        return await self.channel.send(alert)
