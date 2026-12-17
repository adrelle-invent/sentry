"""Personal delivery preferences and idempotent outbox recipients."""

from alembic import op

revision = "14d3a8cb9201"
down_revision = "3bed14ef39da"


def upgrade():
    op.execute("ALTER TABLE users ADD COLUMN notification_preferences jsonb")
    op.execute("""ALTER TABLE outbox_events
        ADD COLUMN recipient_id uuid REFERENCES users(id) ON DELETE CASCADE,
        ADD COLUMN delivery_key varchar(160) UNIQUE""")
    op.execute("""CREATE INDEX ix_notification_inbox ON outbox_events
        (recipient_id, created_at DESC) WHERE recipient_id IS NOT NULL""")


def downgrade():
    op.execute(
        "DELETE FROM outbox_events WHERE event_type LIKE 'notification.%'"
    )
    op.drop_column("outbox_events", "recipient_id")
    op.drop_column("outbox_events", "delivery_key")
    op.drop_column("users", "notification_preferences")
