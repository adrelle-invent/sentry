from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import JSON, DateTime, ForeignKey, Index, Numeric, text
from sqlalchemy.orm import Mapped, mapped_column

from common.base_model import Base, TenancyMixin, UUIDMixin


class Evaluation(Base):
    __tablename__ = "slo_evaluations"
    workspace_id: Mapped[UUID] = mapped_column(
        ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True
    )
    evaluated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Incident(Base, UUIDMixin, TenancyMixin):
    __tablename__ = "incidents"
    __table_args__ = (
        Index(
            "uq_active_incident",
            "workspace_id",
            "service_id",
            "objective",
            unique=True,
            postgresql_where=text("resolved_at IS NULL"),
        ),
    )
    service_id: Mapped[UUID] = mapped_column(ForeignKey("services.id"))
    objective: Mapped[str]
    target: Mapped[Decimal] = mapped_column(Numeric(6, 3))
    severity: Mapped[str]
    opened_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    resolved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    healthy_checks: Mapped[int]
    timeline: Mapped[list[dict]] = mapped_column(JSON)
