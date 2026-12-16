"""Transactional issue notifications and safe concurrent grouping."""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "c39b7e3f9812"
down_revision = "8d9feca97ac7"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "outbox_events",
        sa.Column(
            "id",
            sa.UUID(),
            server_default=sa.text("gen_random_uuid()"),
            primary_key=True,
        ),
        sa.Column(
            "workspace_id",
            sa.UUID(),
            sa.ForeignKey("workspaces.id", ondelete="SET NULL"),
        ),
        sa.Column("event_type", sa.String(100), nullable=False),
        sa.Column("payload", JSONB(), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "pending",
                "processing",
                "published",
                "failed",
                name="outbox_status",
            ),
            server_default="pending",
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("published_at", sa.DateTime(timezone=True)),
        sa.Column("attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "available_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_outbox_ready",
        "outbox_events",
        ["event_type", "available_at"],
        postgresql_where=sa.text("status IN ('pending','processing')"),
    )
    op.create_unique_constraint(
        "uq_issue_fingerprint",
        "issues",
        ["workspace_id", "service_id", "fingerprint"],
    )
    op.create_index(
        "ix_issue_number_lookup",
        "issues",
        ["workspace_id", "service_id", "issue_number"],
    )
    op.create_index(
        "ix_events_unassigned_errors",
        "events",
        ["created_at", "id"],
        postgresql_where=sa.text(
            "issue_id IS NULL AND level IN ('error','fatal')"
        ),
    )
    op.create_index(
        "ix_events_workspace_time", "events", ["workspace_id", "created_at"]
    )


def downgrade():
    op.drop_index("ix_events_workspace_time", table_name="events")
    op.drop_index("ix_events_unassigned_errors", table_name="events")
    op.drop_index("ix_issue_number_lookup", table_name="issues")
    op.drop_constraint("uq_issue_fingerprint", "issues", type_="unique")
    op.drop_table("outbox_events")
    sa.Enum(name="outbox_status").drop(op.get_bind())
