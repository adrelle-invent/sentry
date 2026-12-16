"""Persist SLO transitions and workspace evaluation cursors."""

from alembic import op

revision = "3bed14ef39da"
down_revision = "91bac52013ae"


def upgrade():
    op.execute("""CREATE TABLE slo_evaluations (
        workspace_id uuid PRIMARY KEY REFERENCES workspaces ON DELETE CASCADE,
        evaluated_at timestamptz NOT NULL
    )""")
    op.execute("""CREATE TABLE incidents (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
        service_id uuid NOT NULL REFERENCES services,
        objective varchar NOT NULL,
        target numeric(6,3) NOT NULL,
        severity varchar NOT NULL,
        opened_at timestamptz NOT NULL,
        resolved_at timestamptz,
        healthy_checks integer NOT NULL,
        timeline json NOT NULL
    )""")
    op.create_index("ix_incidents_workspace_id", "incidents", ["workspace_id"])
    op.execute("""CREATE UNIQUE INDEX uq_active_incident ON incidents
        (workspace_id,service_id,objective) WHERE resolved_at IS NULL""")


def downgrade():
    op.drop_table("incidents")
    op.drop_table("slo_evaluations")
