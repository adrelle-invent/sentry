from decimal import Decimal

from sqlalchemy import CheckConstraint, Enum, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from common.base_model import Base, TenancyMixin, TimestampMixin, UUIDMixin
from modules.telemetry.enums import ServiceEnvironment, ServiceStatus
from modules.tenancy.models import Workspace


class Service(Base, UUIDMixin, TimestampMixin, TenancyMixin):
    __tablename__ = "services"

    __table_args__ = tuple(
        CheckConstraint(f"{name} > 0 AND {name} < 100", name=name)
        for name in ("success_target", "latency_target")
    )
    success_target: Mapped[Decimal | None] = mapped_column(Numeric(6, 3))
    latency_target: Mapped[Decimal | None] = mapped_column(Numeric(6, 3))

    slug: Mapped[str] = mapped_column(
        String(36), unique=True, nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)

    environment: Mapped[ServiceEnvironment] = mapped_column(
        Enum(ServiceEnvironment, name="service_environment", native_enum=True),
        nullable=False,
    )
    status: Mapped[ServiceStatus] = mapped_column(
        Enum(ServiceStatus, name="service_status", native_enum=True),
        nullable=False,
    )

    workspace: Mapped[Workspace] = relationship(back_populates="services")
    access_keys: Mapped[list["AccessKey"]] = relationship(  # noqa: F821 # type: ignore
        secondary="access_key_services",
        back_populates="services",
    )
