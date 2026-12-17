# PostgreSQL data model

The application uses PostgreSQL with pgvector. [Alembic revisions](../server/alembic/versions) define the deployed schema, including triggers and history tables. The ORM alone does not describe every database object.

## Where data lives

| Purpose | Tables | Behavior |
| --- | --- | --- |
| Workspace access | `workspaces`, `users`, `user_accounts` | Users belong to a workspace. Session versions allow account changes to invalidate outstanding tokens. |
| Service configuration | `services`, `access_keys`, `access_key_services` | A key grants access to selected services. Deactivation preserves existing telemetry. |
| Ingestion | `events`, `service_metrics` | Workspace-scoped idempotency keys protect retries. Triggers maintain UTC minute counters in the event transaction. |
| Error investigation | `issues`, `issue_activity` | Service fingerprints group repeated failures. Activity records preserve resolution history. |
| SLO monitoring | `incidents`, `slo_evaluations` | One unresolved incident per workspace, service and objective. The evaluation cursor belongs to the workspace. |
| Delivery | `outbox_events` | Persisted jobs track attempts and delivery state. Published history expires only when configured. |
| Optional history | `metrics_hour`, `metrics_day`, `issue_history`, `event_archives`, `expired_event_keys` | Compaction, archival and replay protection preserve reporting after raw data expires. |

See [telemetry models](../server/modules/telemetry/models), [tenancy](../server/modules/tenancy/models.py) and [users](../server/modules/users/models.py).

## Query and migration notes

- Filter by workspace when querying application data. Sum all counter slots before calculating percentages. Use eligible requests as the denominator for service objectives. [Minute counters](TELEMETRY-PIPELINE.md#concurrent-minute-counters) explains the write distribution.
- For long windows, include compacted data. Raw events can expire when the [history worker](TELEMETRY-PIPELINE.md#history-and-verified-expiry) is enabled.
- Local PostgreSQL enables vector on first initialization through [init.sql](../infra/postgres/init.sql). Check existing or hosted databases for the extension before migrating.

## Change the schema

1. Confirm the application database in `server/.env`. Back up any data you need to keep.
2. From the root, run `make migration-create msg="describe the change"` with a host Python environment. The host must be able to reach the database. For the local container use `DB_HOST=127.0.0.1` and the published port as command overrides.
3. Review both directions of the generated revision. Check manual SQL, constraints, triggers, indexes, populated data and lock duration.
4. Run `make migrate` to upgrade the configured database from a one-off API container. Use `make migrate-rollback` only after reviewing the downgrade and possible data loss.
5. Run the [isolated database checks](DEPLOYMENT-RUNBOOK.md#verify-a-release-locally). They exercise selected populated downgrades and upgrades, then restore a dump into a separate database.
