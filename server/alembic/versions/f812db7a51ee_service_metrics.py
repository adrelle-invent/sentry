"""Event time, structured requests and transactional per-minute counters."""

import sqlalchemy as sa

from alembic import op

revision = "f812db7a51ee"
down_revision = "c39b7e3f9812"
branch_labels = None
depends_on = None

# Cumulative latency counts merge across services and time windows without
# averaging percentiles. One transition table contains only rows actually written.
LIMITS = (25, 50, 100, 200, 300, 500, 750, 1000, 2000, 5000, 10000)
COUNTERS = {
    "events": "true",
    **{
        level + "_count": f"level='{level}'"
        for level in ("debug", "info", "warn", "error", "fatal")
    },
    "requests": "status < 400 OR status >= 500",
    "failures": "status >= 500",
    "client_errors": "status BETWEEN 400 AND 499",
    **{
        f"le_{ms}": f"(status < 400 OR status >= 500) AND duration <= {ms}"
        for ms in LIMITS
    },
}


def aggregate(source, sign):
    fields = ", ".join(COUNTERS)
    counts = ", ".join(
        f"{sign}count(*) FILTER (WHERE {predicate})"
        for predicate in COUNTERS.values()
    )
    changes = ", ".join(
        f"{name}=service_metrics.{name}+excluded.{name}" for name in COUNTERS
    )
    return f"""
    WITH samples AS MATERIALIZED (
      SELECT workspace_id,service_id,occurred_at,level,
        CASE WHEN event_type='http.request.completed' THEN (attributes->>'http_status_code')::int END AS status,
        CASE WHEN event_type='http.request.completed' THEN (attributes->>'duration_ms')::double precision END AS duration
      FROM {source}
    )
    INSERT INTO service_metrics (workspace_id,service_id,bucket,{fields})
    SELECT workspace_id,service_id,date_trunc('minute',occurred_at,'UTC'),{counts} FROM samples
    GROUP BY 1,2,3 ORDER BY 1,2,3
    ON CONFLICT (workspace_id,service_id,bucket) DO UPDATE SET {changes}
    """


def upgrade():
    op.add_column(
        "events",
        sa.Column(
            "event_type", sa.String(64), nullable=False, server_default="log"
        ),
    )
    op.add_column("events", sa.Column("span_id", sa.String(64)))
    op.add_column(
        "events", sa.Column("occurred_at", sa.DateTime(timezone=True))
    )
    op.execute(
        "UPDATE events SET occurred_at=created_at WHERE occurred_at IS NULL"
    )
    op.alter_column(
        "events", "occurred_at", nullable=False, server_default=sa.func.now()
    )
    op.create_index(
        "ix_events_workspace_occurred",
        "events",
        ["workspace_id", "occurred_at"],
    )
    op.create_table(
        "service_metrics",
        sa.Column(
            "workspace_id",
            sa.UUID(),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "service_id",
            sa.UUID(),
            sa.ForeignKey("services.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("bucket", sa.DateTime(timezone=True), primary_key=True),
        *(
            sa.Column(name, sa.BigInteger(), nullable=False, server_default="0")
            for name in COUNTERS
        ),
    )
    op.create_index(
        "ix_service_metrics_time", "service_metrics", ["workspace_id", "bucket"]
    )
    op.execute(aggregate("events", ""))
    for action, relation, sign in (
        ("insert", "NEW", ""),
        ("delete", "OLD", "-"),
    ):
        fn = "metrics_after_" + action
        op.execute(f"""CREATE FUNCTION {fn}() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            {aggregate("changed_events", sign)};
            RETURN NULL;
          END $$""")
        op.execute(f"""CREATE TRIGGER {fn} AFTER {action} ON events
            REFERENCING {relation} TABLE AS changed_events
            FOR EACH STATEMENT EXECUTE FUNCTION {fn}()""")


def downgrade():
    for action in ("insert", "delete"):
        op.execute(f"DROP TRIGGER metrics_after_{action} ON events")
        op.execute(f"DROP FUNCTION metrics_after_{action}()")
    op.drop_table("service_metrics")
    op.drop_index("ix_events_workspace_occurred", table_name="events")
    for name in ("span_id", "event_type", "occurred_at"):
        op.drop_column("events", name)
