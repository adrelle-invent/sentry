import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    JSON,
    UUID,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    false,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from common.base_model import Base, TenancyMixin, TimestampMixin, UUIDMixin

if TYPE_CHECKING:
    from modules.telemetry.models.event import Event


class Issue(Base, UUIDMixin, TimestampMixin, TenancyMixin):
    __tablename__ = "issues"
    __table_args__ = (
        UniqueConstraint(
            "workspace_id",
            "service_id",
            "fingerprint",
            name="uq_issue_fingerprint",
        ),
        Index(
            "ix_issue_number_lookup",
            "workspace_id",
            "service_id",
            "issue_number",
        ),
    )

    service_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("services.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    issue_number: Mapped[int] = mapped_column(Integer, nullable=False)
    fingerprint: Mapped[str] = mapped_column(
        String(128), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(
        String(30), nullable=False, server_default="open"
    )
    version: Mapped[int] = mapped_column(server_default="0")
    resolved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    is_regression: Mapped[bool] = mapped_column(Boolean, server_default=false())
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    endpoint: Mapped[str | None] = mapped_column(String(512), nullable=True)
    method: Mapped[str | None] = mapped_column(String(10), nullable=True)
    evidence: Mapped[dict | list | None] = mapped_column(JSON, nullable=True)
    occurrence_count: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="1", default=1
    )
    first_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    scenario: Mapped[str | None] = mapped_column(Text, nullable=True)
    severity: Mapped[str | None] = mapped_column(String(30), nullable=True)
    category: Mapped[str | None] = mapped_column(String(50), nullable=True)
    risk_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    root_cause: Mapped[str | None] = mapped_column(Text, nullable=True)
    business_impact: Mapped[str | None] = mapped_column(Text, nullable=True)
    recommendations: Mapped[list | dict | None] = mapped_column(
        JSON, nullable=True
    )

    embedding_space: Mapped[str | None] = mapped_column(String(64))
    embedding_retry_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    embedding: Mapped[list[float] | None] = mapped_column(
        Vector(dim=1536),
        deferred=True,
        nullable=True,
    )

    events: Mapped[list["Event"]] = relationship(
        back_populates="issue",
        cascade="all, delete-orphan",
    )


class IssueActivity(Base, TenancyMixin):
    __tablename__ = "issue_activity"

    issue_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("issues.id", ondelete="CASCADE"), primary_key=True
    )
    version: Mapped[int] = mapped_column(primary_key=True)
    action: Mapped[str] = mapped_column(String(16))
    # Preserve attribution after a user is removed from the workspace.
    actor_id: Mapped[uuid.UUID | None]
    actor_name: Mapped[str | None] = mapped_column(String(201))
    note: Mapped[str | None] = mapped_column(Text)
    was_regression: Mapped[bool]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
