"""Spread concurrent updates across minute counters without changing totals."""

import sqlalchemy as sa

from alembic import op

revision = "c0fb312a7b90"
down_revision = "f812db7a51ee"
branch_labels = None
depends_on = None

# Freeze the counter definitions for both directions of this migration.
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


def replace_functions(split: bool) -> None:
    slot = ",metric_slot" if split else ""
    keys = f"workspace_id,service_id,bucket{slot}"
    fields = ", ".join(COUNTERS)
    changes = ", ".join(
        f"{name}=service_metrics.{name}+excluded.{name}" for name in COUNTERS
    )
    for action, sign in (("insert", ""), ("delete", "-")):
        counts = ", ".join(
            f"{sign}count(*) FILTER (WHERE {predicate})"
            for predicate in COUNTERS.values()
        )
        op.execute(f"""
            CREATE OR REPLACE FUNCTION metrics_after_{action}()
            RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
              WITH samples AS MATERIALIZED (
                SELECT workspace_id, service_id, level{slot},
                  date_trunc('minute', occurred_at, 'UTC') AS bucket,
                  CASE WHEN event_type='http.request.completed'
                    THEN (attributes->>'http_status_code')::int END AS status,
                  CASE WHEN event_type='http.request.completed'
                    THEN (attributes->>'duration_ms')::double precision END AS duration
                FROM changed_events
              )
              INSERT INTO service_metrics ({keys},{fields})
              SELECT {keys},{counts} FROM samples
              GROUP BY {keys} ORDER BY {keys}
              ON CONFLICT ({keys}) DO UPDATE SET {changes};
              RETURN NULL;
            END $$
        """)


def upgrade() -> None:
    # Add a constant first. Old events and counters stay paired in slot zero.
    for table in ("events", "service_metrics"):
        op.add_column(
            table,
            sa.Column(
                "metric_slot",
                sa.SmallInteger(),
                nullable=False,
                server_default="0",
            ),
        )
    op.alter_column(
        "events",
        "metric_slot",
        server_default=sa.text("mod(pg_backend_pid(), 8)"),
    )
    op.drop_constraint("pk_service_metrics", "service_metrics", type_="primary")
    op.create_primary_key(
        "pk_service_metrics",
        "service_metrics",
        ["workspace_id", "service_id", "bucket", "metric_slot"],
    )
    replace_functions(True)


def downgrade() -> None:
    # Lock in ingestion order. Preserve counters even if raw history has expired.
    op.drop_column("events", "metric_slot")
    op.execute("LOCK TABLE service_metrics IN ACCESS EXCLUSIVE MODE")
    sums = ", ".join(f"sum({name}) AS {name}" for name in COUNTERS)
    op.execute(f"""
        CREATE TEMP TABLE merged_metrics ON COMMIT DROP AS
        SELECT workspace_id,service_id,bucket,{sums} FROM service_metrics
        GROUP BY workspace_id,service_id,bucket
    """)
    op.execute("TRUNCATE service_metrics")
    op.drop_column("service_metrics", "metric_slot")
    op.create_primary_key(
        "pk_service_metrics",
        "service_metrics",
        ["workspace_id", "service_id", "bucket"],
    )
    op.execute("INSERT INTO service_metrics SELECT * FROM merged_metrics")
    replace_functions(False)
