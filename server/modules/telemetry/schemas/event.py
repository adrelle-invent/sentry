from datetime import UTC, datetime
from math import isfinite
from typing import Any
from uuid import UUID

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    model_validator,
)

from common.pagination import PaginatedResponse, PaginationParams
from modules.telemetry.enums import EventLevel


class EventBase(BaseModel):
    workspace_id: UUID
    service_id: UUID
    event_type: str = Field(
        default="log", min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.-]+$"
    )
    span_id: str | None = Field(None, min_length=1, max_length=64)
    occurred_at: AwareDatetime = Field(
        default_factory=lambda: datetime.now(UTC)
    )
    trace_id: str | None = Field(None, max_length=64)
    level: EventLevel
    message: str
    attributes: dict[str, Any] = Field(default_factory=dict)


class EventCreate(EventBase):
    model_config = ConfigDict(extra="forbid")
    issue_id: None = None
    idempotency_key: str | None = Field(None, min_length=1, max_length=128)

    @model_validator(mode="after")
    def validate_storage(self):
        if not self.message.strip():
            raise ValueError("Message must not be blank")
        for key, limit in (
            ("http_endpoint", 512),
            ("endpoint", 512),
            ("http_method", 10),
            ("method", 10),
        ):
            value = self.attributes.get(key)
            if value is not None and (
                not isinstance(value, str) or len(value) > limit
            ):
                raise ValueError(
                    f"{key} must be a string of at most {limit} characters"
                )

        if self.event_type == "http.request.completed":
            status = self.attributes.get("http_status_code")
            duration = self.attributes.get("duration_ms")
            if type(status) is not int or not 200 <= status <= 599:
                raise ValueError(
                    "A completed request requires http_status_code between 200 and 599"
                )
            if (
                type(duration) not in (int, float)
                or not 0 <= duration <= 86400000
            ):
                raise ValueError(
                    "A completed request requires numeric duration_ms between 0 and 86400000"
                )
            for key in ("http_method", "http_endpoint"):
                if not (self.attributes.get(key) or "").strip():
                    raise ValueError(f"A completed request requires {key}")

        # PostgreSQL text/JSON values cannot contain NUL.
        def check(value, depth=0):
            if depth > 32:
                raise ValueError("Event attributes exceed 32 nested levels")
            if isinstance(value, float) and not isfinite(value):
                raise ValueError("Non-finite numbers are not supported")
            if isinstance(value, str):
                if "\x00" in value:
                    raise ValueError("NUL characters are not supported")
                value.encode("utf-8")
            elif isinstance(value, dict):
                for k, v in value.items():
                    check(k, depth + 1)
                    check(v, depth + 1)
            elif isinstance(value, list):
                for v in value:
                    check(v, depth + 1)

        check(
            [
                self.message,
                self.trace_id,
                self.span_id,
                self.attributes,
                self.idempotency_key,
            ]
        )
        return self


class QueuedEvent(EventCreate):
    idempotency_key: str = Field(min_length=1, max_length=128)


class EventBatchCreate(BaseModel):
    events: list[EventCreate] = Field(..., min_length=1, max_length=100)


class EventBatchResponse(BaseModel):
    status: str
    accepted_count: int
    queue_ids: list[str]


class EventResponse(EventBase):
    issue_id: UUID | None = None
    id: UUID
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class PaginatedEventsResponse(PaginatedResponse):
    items: list[EventResponse]


class CursorPage(BaseModel):
    items: list[EventResponse]
    next_cursor: str | None


class EventFilterParams(PaginationParams):
    cursor: str | None = Field(None, max_length=96)

    service_id: UUID | None = None
    level: EventLevel | None = None
