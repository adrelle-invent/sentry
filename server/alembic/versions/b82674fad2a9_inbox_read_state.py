"""Persist per-recipient read state for published inbox notifications."""

from alembic import op

revision = "b82674fad2a9"
down_revision = "396e92d05cf4"


def upgrade():
    op.execute("ALTER TABLE outbox_events ADD COLUMN read_at timestamptz")
    op.execute("""CREATE INDEX ix_inbox_unread ON outbox_events (recipient_id,workspace_id)
        WHERE recipient_id IS NOT NULL AND read_at IS NULL
        AND event_type='notification.in_app' AND status='published'""")


def downgrade():
    op.drop_index("ix_inbox_unread", table_name="outbox_events")
    op.drop_column("outbox_events", "read_at")
