"""Disjoint service rollups, archive manifests and replay protection."""

from alembic import op

revision = "04cd8a759fb0"
down_revision = "14d3a8cb9201"
fields = "events debug_count info_count warn_count error_count fatal_count requests failures client_errors le_25 le_50 le_100 le_200 le_300 le_500 le_750 le_1000 le_2000 le_5000 le_10000".split()


def delete_trigger(condition=""):
    op.execute("DROP TRIGGER metrics_after_delete ON events")
    op.execute(f"""CREATE TRIGGER metrics_after_delete AFTER DELETE ON events
        REFERENCING OLD TABLE AS changed_events FOR EACH STATEMENT {condition}
        EXECUTE FUNCTION metrics_after_delete()""")


def upgrade():
    counters = ", ".join(f"{key} bigint NOT NULL" for key in fields)
    columns = ", ".join(fields)
    for unit in ("hour", "day"):
        detail = "minutes jsonb NOT NULL," if unit == "hour" else ""
        op.execute(f"""CREATE TABLE metrics_{unit} (
            workspace_id uuid REFERENCES workspaces ON DELETE CASCADE,
            service_id uuid REFERENCES services ON DELETE CASCADE,
            bucket timestamptz NOT NULL, {detail} {counters},
            PRIMARY KEY(workspace_id,bucket,service_id))""")
    op.execute(f"""CREATE VIEW metric_totals AS
        SELECT workspace_id,service_id,bucket,{columns} FROM service_metrics
        UNION ALL SELECT workspace_id,service_id,bucket,{columns} FROM metrics_hour
        UNION ALL SELECT workspace_id,service_id,bucket,{columns} FROM metrics_day""")
    types = ", ".join(f"{key} bigint" for key in fields)
    op.execute(f"""CREATE VIEW metric_minutes AS
        SELECT workspace_id,service_id,bucket,bucket AS hour_start,{columns} FROM service_metrics
        UNION ALL SELECT h.workspace_id,h.service_id,m.bucket,h.bucket,{", ".join("m." + k for k in fields)}
        FROM metrics_hour h CROSS JOIN LATERAL jsonb_to_recordset(h.minutes)
        AS m(bucket timestamptz,{types})""")
    op.execute("""CREATE TABLE event_archives (
        object_key text PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
        checksum text NOT NULL, row_count integer NOT NULL, byte_count bigint NOT NULL,
        expires_at timestamptz NOT NULL, verified_at timestamptz, expired_at timestamptz)""")
    op.execute(
        "CREATE INDEX ix_archive_expiry ON event_archives(expires_at) WHERE expired_at IS NULL"
    )
    op.execute("""CREATE TABLE issue_history (
        workspace_id uuid REFERENCES workspaces ON DELETE CASCADE,
        issue_id uuid REFERENCES issues ON DELETE CASCADE,
        day date NOT NULL, occurrences bigint NOT NULL, sample jsonb NOT NULL,
        PRIMARY KEY(workspace_id,issue_id,day))""")
    op.execute("""CREATE TABLE expired_event_keys (
        workspace_id uuid REFERENCES workspaces ON DELETE CASCADE,
        idempotency_key varchar(128), expires_at timestamptz NOT NULL,
        PRIMARY KEY(workspace_id,idempotency_key))""")
    op.execute(
        "CREATE INDEX ix_replay_expiry ON expired_event_keys(expires_at)"
    )
    delete_trigger(
        "WHEN (current_setting('telemetry.expiring',true) IS DISTINCT FROM 'yes')"
    )
    # Runs after metrics_after_insert. Any replay is removed as a correction
    # with its original slot in the same transaction, even after a unique-key wait.
    op.execute("""CREATE FUNCTION suppress_expired_replays() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        DELETE FROM events e USING inserted i JOIN expired_event_keys k
          ON k.workspace_id=i.workspace_id AND k.idempotency_key=i.idempotency_key
          WHERE e.id=i.id AND k.expires_at>now();
        RETURN NULL;
      END $$""")
    op.execute("""CREATE TRIGGER suppress_expired_replays AFTER INSERT ON events
        REFERENCING NEW TABLE AS inserted FOR EACH STATEMENT
        EXECUTE FUNCTION suppress_expired_replays()""")


def downgrade():
    op.execute("""DO $$ BEGIN
        IF EXISTS(SELECT FROM event_archives) OR EXISTS(SELECT FROM metrics_day)
           OR EXISTS(SELECT FROM metrics_hour) THEN
            RAISE EXCEPTION 'Restore history backup before removing retention schema';
        END IF;
    END $$""")
    op.execute("DROP TRIGGER suppress_expired_replays ON events")
    op.execute("DROP FUNCTION suppress_expired_replays()")
    delete_trigger()
    op.execute("DROP VIEW metric_minutes,metric_totals")
    op.execute(
        "DROP TABLE metrics_hour,metrics_day,event_archives,issue_history,expired_event_keys"
    )
