import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    UUID,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from common.base_model import Base, TenancyMixin, UUIDMixin
from modules.telemetry.enums import EventLevel
from modules.telemetry.models.issue import Issue
from modules.tenancy.models import Workspace


class Event(Base, UUIDMixin, TenancyMixin):
    __tablename__ = "events"
    __table_args__ = (
        Index("ix_events_workspace_occurred", "workspace_id", "occurred_at"),
        Index("ix_events_workspace_time", "workspace_id", "created_at"),
        Index(
            "ix_events_unassigned_errors",
            "created_at",
            "id",
            postgresql_where=text(
                "issue_id IS NULL AND level IN ('error','fatal')"
            ),
        ),
        Index(
            "ix_events_issue_time",
            "issue_id",
            "occurred_at",
            postgresql_where=text("issue_id IS NOT NULL"),
        ),
        UniqueConstraint(
            "workspace_id",
            "idempotency_key",
        ),
    )

    # Keep the original counter slot when a different connection deletes a row.
    metric_slot: Mapped[int] = mapped_column(
        SmallInteger, server_default=text("mod(pg_backend_pid(), 8)")
    )
    idempotency_key: Mapped[str] = mapped_column(
        String(128),
        nullable=False,
        index=True,
    )
    service_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("services.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    issue_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("issues.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    event_type: Mapped[str] = mapped_column(String(64), server_default="log")
    span_id: Mapped[str | None] = mapped_column(String(64))
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    trace_id: Mapped[str | None] = mapped_column(
        String(64), nullable=True, index=True
    )
    level: Mapped[EventLevel] = mapped_column(
        Enum(EventLevel, name="event_level", native_enum=True),
        nullable=False,
        index=True,
    )
    message: Mapped[str] = mapped_column(Text, nullable=False)
    attributes: Mapped[dict[str, Any]] = mapped_column(
        JSON, nullable=False, server_default=text("'{}'")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    issue: Mapped[Issue] = relationship(back_populates="events")
    workspace: Mapped[Workspace] = relationship(back_populates="events")
