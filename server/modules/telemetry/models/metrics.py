from sqlalchemy import (
    BigInteger,
    Column,
    DateTime,
    ForeignKey,
    Index,
    SmallInteger,
    Table,
    Uuid,
)

from common.base_model import Base

LATENCY_BOUNDS = (25, 50, 100, 200, 300, 500, 750, 1000, 2000, 5000, 10000)
COUNTERS = (
    "events",
    "debug_count",
    "info_count",
    "warn_count",
    "error_count",
    "fatal_count",
    "requests",
    "failures",
    "client_errors",
    *(f"le_{limit}" for limit in LATENCY_BOUNDS),
)
service_metrics = Table(
    "service_metrics",
    Base.metadata,
    Column(
        "workspace_id",
        Uuid,
        ForeignKey("workspaces.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "service_id",
        Uuid,
        ForeignKey("services.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("bucket", DateTime(timezone=True), primary_key=True),
    Column("metric_slot", SmallInteger, primary_key=True, server_default="0"),
    *(
        Column(key, BigInteger, nullable=False, server_default="0")
        for key in COUNTERS
    ),
    Index("ix_service_metrics_time", "workspace_id", "bucket"),
)


# Read-only views. The hourly fragments preserve exact rolling boundaries.
def history_view(name, *extra):
    from sqlalchemy import column, table

    return table(
        name,
        column("workspace_id", Uuid),
        column("service_id", Uuid),
        column("bucket", DateTime(timezone=True)),
        *(column(k, BigInteger) for k in COUNTERS),
        *extra,
    )


metric_totals = history_view("metric_totals")
metric_minutes = history_view(
    "metric_minutes", Column("hour_start", DateTime(timezone=True))
)
