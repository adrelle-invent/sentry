"""Record issue state transitions and index time-based recurrence queries."""

import sqlalchemy as sa

from alembic import op

revision = "7ac31e5129b6"
down_revision = "c0fb312a7b90"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "issues",
        sa.Column("version", sa.Integer, nullable=False, server_default="0"),
    )
    op.add_column(
        "issues", sa.Column("resolved_at", sa.DateTime(timezone=True))
    )
    op.add_column(
        "issues",
        sa.Column(
            "is_regression",
            sa.Boolean,
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.execute(
        "UPDATE issues SET resolved_at=updated_at WHERE status='resolved'"
    )
    op.create_table(
        "issue_activity",
        sa.Column(
            "issue_id",
            sa.Uuid,
            sa.ForeignKey("issues.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("version", sa.Integer, primary_key=True),
        sa.Column(
            "workspace_id",
            sa.Uuid,
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("action", sa.String(16), nullable=False),
        sa.Column("actor_id", sa.Uuid),
        sa.Column("actor_name", sa.String(201)),
        sa.Column("note", sa.Text),
        sa.Column("was_regression", sa.Boolean, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_issue_activity_workspace_id", "issue_activity", ["workspace_id"]
    )
    op.create_index(
        "ix_events_issue_time",
        "events",
        ["issue_id", "occurred_at"],
        postgresql_where=sa.text("issue_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_events_issue_time", table_name="events")
    op.drop_table("issue_activity")
    for name in ("is_regression", "resolved_at", "version"):
        op.drop_column("issues", name)
