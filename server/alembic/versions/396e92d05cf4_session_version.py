"""Invalidate sessions after account security changes."""

from alembic import op

revision = "396e92d05cf4"
down_revision = "bae420153f83"


def upgrade():
    op.execute(
        "ALTER TABLE users ADD COLUMN session_version integer NOT NULL DEFAULT 0"
    )


def downgrade():
    op.drop_column("users", "session_version")
