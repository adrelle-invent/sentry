# Telemetry ingestion and issue processing

## Producer and administrator access

Set `SENTRY_URL` to the API origin (locally `http://localhost:3001`) and `SENTRY_INGEST_KEY` to a producer key in your shell. Save the [example completion](#structured-request-events) as `event.json` with your own IDs and a current timestamp. Alternatively, use the [REST Client examples](examples/telemetry.http).

Both event POST routes require an `X-API-Key` header. Sign in at `/login`, open Settings and create a key assigned to the services that will send events. Save the secret when shown. Each service must be active and belong to the key's workspace. An empty assignment grants no access. Send the following request with a body like the example below.

```sh
curl --fail-with-body "$SENTRY_URL/api/v1/events" \
  -H "X-API-Key: $SENTRY_INGEST_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary @event.json
```

The API reads the active key, expiration and service assignments from PostgreSQL once per request. It rejects a mixed unauthorized batch before Redis receives any of it. Revocation takes effect on the next lookup. Already accepted entries still drain. A database outage can prevent fresh authorization even while Redis is online. Keep retry keys stable.

### Console authentication

Apply `alembic upgrade head` before deploying the API and workers. Migration `396e92d05cf4` adds an account session version. Existing sessions must sign in again. The migration preserves existing verification timestamps. Set `FRONTEND_URL` to the browser-facing origin, defaulting to `http://localhost:3000`.

Console accounts are administrator-created. Public signup is disabled. Password recovery uses a signed 30-minute link delivered through the local API log or SMTP outside local development. Password changes invalidate sessions and pending reset links. The dashboard checks `GET /api/v1/auth/me` before rendering. Dashboard data, PDF exports and the legacy trends alias require an active, verified workspace account. Only the two event submission endpoints accept service API keys. The welcome, login, recovery and verification pages remain public.

| Role | Console permissions |
| --- | --- |
| Member | View telemetry, issues, incidents and reports, inspect fixes and manage personal notifications |
| Admin | Member access plus issue transitions, event deletion, service and API-key management, and member account administration |
| Owner | Admin access plus privileged account administration and role grants |

Use **Settings → Workspace users** to create an account or edit one. New accounts require a permanent email address and a 12–128 character password. Users manage their own passwords through personal settings or password recovery. Accounts cannot delete or deactivate themselves or change their own role.

### Email verification in log-only mode

1. Create an active account. The API builds a multipart email and records an `email_verification` preview with the user ID, sender, recipient, subject, signed `link`, plain `text` and rendered `html`. An inactive account receives a link on activation if still unverified.
2. From the repository root, run `docker compose -f infra/docker-compose.yml logs --tail 100 api` and locate the entry for that user. Open the link, click **Verify email**, then sign in. The page sends the fragment token in the body of `POST /api/v1/auth/verify-email`.
3. Links expire after 30 minutes. A correct password on an unverified account generates another link and returns HTTP 403. The first successful verification consumes all outstanding links for that account version.

Verification uses the API log in every environment, even when SMTP is configured. To preview the layout, save the decoded `html` field to a private temporary HTML file, open it locally, then delete it. The button and fallback URL use the same signed link. Configure `FRONTEND_URL` to point at the console and `SMTP_FROM` to preview the intended sender. Treat the links as secrets. Restrict log access and keep verification entries out of telemetry exports. This development flow confirms access to the link without proving mailbox ownership.

`POST /api/v1/auth/login` issues a bearer token stored in session storage for the tab. Expiry returns the user to sign-in. Signing out clears the local token. Password, role and activation changes invalidate existing tokens at the next authenticated request. No refresh tokens are issued by this flow.

After migrations, run `make migrate-seed` to initialize the configured `DASHBOARD_WORKSPACE_SLUG`. Supply the workspace name and first owner details when prompted or set `SEED_WORKSPACE_NAME`, `SEED_USER_EMAIL`, `SEED_USER_FIRST`, `SEED_USER_LAST` and `SEED_USER_PASSWORD` (12–128 characters). Existing owners are left alone. Sign in to request email verification. Add services and issue access keys through Settings.

Revision `89436ecd1439` now copies explicit true grants for services within the key's workspace before removing the old JSON column. A database that already applied the original revision will skip this step. Review existing assignments in Settings, restore known grants from backup or issue replacement keys. Do not downgrade to reconstruct lost grants.

## Structured request events

Emit one completion per request, including failures. Use the route template to avoid recording query strings and customer IDs. Replace the example workspace and service UUIDs with a matching pair. Generate the event timestamp at the source.

```json
{
  "workspace_id": "00000000-0000-4000-8000-000000000001",
  "service_id": "10000000-0000-4000-8000-000000000001",
  "idempotency_key": "checkout-01JX7KZQ1",
  "event_type": "http.request.completed",
  "occurred_at": "2026-12-15T08:23:11.018+08:00",
  "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",
  "span_id": "00f067aa0ba902b7",
  "level": "error",
  "message": "Upstream timeout",
  "attributes": {
    "http_method": "POST",
    "http_endpoint": "/orders/{id}/checkout",
    "http_status_code": 503,
    "duration_ms": 1500.2,
    "release": "v1.2.0",
    "exception_type": "Timeout"
  }
}
```

Completed requests require method, endpoint, integer status from 200 to 599 and numeric duration from 0 to 86,400,000 ms. Trace, span, release and exception metadata are optional. Omitting event type defaults to `log`. Omitting event time uses receipt time. Supplied timestamps must include a timezone. Historical logs use their original creation time.

## Starter service objectives

| Measure | Rolling 30-day objective | Calculation |
| --- | --- | --- |
| Request success | At least 99.9% | 2xx and 3xx / eligible requests |
| Latency | At least 95% within 500 ms | Eligible requests taking at most 500 ms / eligible requests |

Eligible requests include 2xx, 3xx and 5xx completions. Reports show 4xx separately. Ordinary logs contribute only to log trends. The error budget permits one 5xx per thousand eligible requests. At 10,000 requests, 12 failures consume 120% of the budget. With no eligible requests, the result is unknown. Missing telemetry and outages with no emitted completions are invisible to these indicators. Contractual uptime requires an independent availability signal.

`GET /api/v1/events/reports` defaults to 30 days. Use `period=24h` or `period=7d` for previews, and optionally filter by `service_id` or `environment`. Each response compares the selected window with the preceding window of equal length. `GET /api/v1/events/trends` defaults to 24 hourly points. The original `/v1/events/trends` URL also works.

PostgreSQL updates UTC minute counters in the event insert or delete transaction. Treat source fields as immutable. Deduplicated retries add no counts. Windows include the current partial minute and end at the next minute boundary. Late events count in their original minute. Reports sum counts across services before computing percentages. Latency percentiles show the first cumulative histogram bound covering the requested percentile, up to 10,000 ms. The 500 ms objective uses its own exact counter.

### Concurrent minute counters

Migration `c0fb312a7b90` keeps event persistence and counters in one transaction. Each connection uses `mod(pg_backend_pid(), 8)` to select a counter row within a workspace, service and UTC minute. Connections can share a slot. Each event stores its original slot so a delete on another connection reverses the same counts. Historical rows start in slot zero. Always sum over slots before evaluating objectives.

Apply the migration before starting updated workers. Schedule a low-traffic window because replacing the metric primary key takes an exclusive lock. Downgrade merges all slots by service and minute and needs temporary storage. This change can increase the number of minute rows scanned by reports by up to eight times. Run `bash infra/test-workers.sh` to verify replay, transaction rollback and a populated migration round trip in disposable containers.

### Error budget burn

Each service in `GET /api/v1/events/reports` includes `burn.success` and `burn.latency`. Each signal contains a state and a map of rates keyed by minutes (`5`, `30`, `60`, `360`). The report sums disjoint time bands from the same minute counters used for the period totals. Recent windows end at the next minute boundary and include the partial current minute, regardless of report period.

Divide the observed bad fraction by the allowed fraction. A 5xx consumes success budget. An eligible completion over 500 ms consumes latency budget. A window with no eligible requests returns null. Critical requires at least 14.4× for both 5 and 60 minutes. Warning requires at least 6× for both 30 and 360 minutes. Critical takes precedence. If neither rule fires, the state is unknown without recent five-minute traffic and below threshold otherwise.

Admins can set optional `success_target` and `latency_target` percentages in service settings. Both accept up to three decimal places strictly between 0 and 100. Clear a field or send null to restore the default (99.9% successful, 95% within 500 ms). Service rows and single-service reports use the effective targets. Workspace totals use defaults.

### Automatic incidents

Apply `alembic upgrade head` from the server environment before starting the updated API and Compose `incident_worker`. The worker runs ten seconds after each UTC minute boundary. It reads the preceding six hours of completed minute counters. Reports include the current partial minute and show burn even at low volume, so their signal can differ from incident state.

- Evaluate active services with at least one eligible request in the last completed minute and at least 100 in the last five. These are initial learning defaults.
- Open one incident per workspace, service and objective. Keep the original target through recovery. Escalate warning to critical once and retain peak severity.
- Resolve after five consecutive minute checks below both trigger rules. Missing traffic, inactive services, skipped minutes and renewed breaches interrupt recovery. A subsequent breach creates a new incident.
- Commit the workspace cursor and transitions together. Duplicate or older checks are ignored. Once initialized, the worker replays up to five completed minutes per tick after downtime. Older gaps reset recovery progress. The oldest queued Redis entry holds evaluation at the start of its enqueue minute until persistence catches up. This is a shared queue, so a stuck entry delays all workspaces. Producers sending old events after evaluation can still change future windows without rewriting past timelines.

Deactivate services in Settings instead of deleting them. Inactive services reject new submissions but accepted events still drain. Open incidents move to `status=paused` until reactivation. Pausing does not count as recovery.

Use the Incidents page or `GET /api/v1/incidents?status=active`. Select `status=resolved` for history. Filter by `service_id` and advance `offset` by 50 while `has_more` is true. Each transition records burn rates and the five-minute eligible count. Issue resolution remains independent.

Run `bash infra/test-workers.sh` for the isolated migration and concurrent incident replay.

## Delivery contract

Send a single event to `POST /api/v1/events` or up to 100 events in an `events` array to `POST /api/v1/events/batch`. Keep requests under 1 MiB. Give each logical event its own stable `idempotency_key` (1–128 characters) unique within its workspace. Send the same key and body on every retry. Omitting it generates a new key on each submission. PostgreSQL deduplicates while the original event row exists.

| HTTP result | Producer action |
| --- | --- |
| 202 | Redis accepted the write. Persistence and issue grouping run asynchronously. |
| 401 | Supply a valid, active, unexpired key. |
| 403 | Check workspace, service assignment and active status for every event. |
| 413 | Reduce the payload size. Split a large batch and keep the event keys. |
| 422 | Correct the payload. The API validates the entire batch before enqueueing. |
| 429 | Back off. The default limit is 200 requests per second per source IP, shared between single and batch requests. |
| 503 or timeout | Retry with bounded exponential backoff and jitter using the original keys. A lost response can follow a successful enqueue. |

The ingest path deliberately skips a PostgreSQL outbox. Redis loss before persistence can lose accepted events. Producers that need stronger guarantees should spool locally until they can replay. The HTTP path validates structure, field lengths, and types. The worker checks service membership in a batch. Unknown service/workspace pairs and malformed records are discarded with a warning. Database outages leave entries pending for reclamation.

The worker consumes up to 500 entries per read. Redis 8.2 or later is required for acknowledgement-aware removal. Entries become eligible for deletion only after all consumer groups acknowledge them. The default 100,000-entry cap rejects further batches instead of trimming unread records. The supplied Redis container also uses a 160 MiB memory limit with no eviction. The effective capacity depends on entry size and cache use. Monitor Redis memory, stream length, consumer group lag, pending age, rejection counts, and worker discard warnings. Behind a proxy, verify that the source IP reflects the intended sender.

## Issue worker

The Compose service named `issue_auditor` is the issue grouping worker. It drains batches of 500 ungrouped error and fatal events and sleeps two seconds when idle. It uses row locks, per-service serialization and a unique workspace/service/fingerprint constraint. Evidence retains the latest sample trace and attributes.

Priority is an operational heuristic, capped at 10. The base is 5 for errors and 8 for fatal events. Each tenfold increase in lifetime occurrences adds one point. The error-free metric measures the share of persisted workspace events without error or fatal level in the last 24 hours. A window without events has no score. `ERROR_FREE_TARGET` defaults to 99.9 percent. This metric cannot establish request success, availability, or a contractual uptime SLA.

### Issue resolution and regression

Apply Alembic revision `7ac31e5129b6` before deploying the updated API and workers. Building the partial occurrence index on a populated events table can block writes. Schedule the upgrade accordingly. Existing resolved rows use their last update time as the initial resolution boundary. Downgrading this revision drops activity history.

The Issues page filters by All, Open or Resolved. The same status filter applies to PDF exports. Signed-in members can inspect resolution history. Owners and admins can resolve an open issue with an optional note of up to 2,000 characters. The resolving user can undo within ten seconds. An administrator can reopen a resolved issue later using Actions. An undo records a new activity and restores the prior regression indicator. Status changes preserve the actual last occurrence time.

- `GET /api/v1/issues?status=resolved` filters before the result limit. Omit status for all issues.
- `GET /api/v1/issues/{issue_id}/activity` returns current status, version, permissions and up to 50 newest activities. Pass the oldest displayed version as `before` for earlier entries.
- `POST /api/v1/issues/{issue_id}/activity` accepts the current integer version and an action of `resolve`, `undo` or `reopen`. Only resolve accepts a note. A stale version or expired undo returns 409. Refresh the issue before trying another action.

The grouping worker locks the issue and considers persisted occurrences strictly after the most recent resolution. Five distinct events spanning at most ten minutes reopen it. Stable producer idempotency keys prevent retries from counting twice. The worker queries both sides of new event times to account for late arrivals. It skips the recurrence query for open issues. A regression, its history entry and the alert intent commit together. Earlier notes remain available.

Run `bash infra/test-workers.sh` to exercise authorization, concurrent resolution, stale versions, undo expiry, late events, duplicate deliveries and alert counts in disposable containers.

## Past fixes and calendar-year reports

To investigate a recurring problem, open **Issues** and select the issue. Signed-in users see the exact fingerprint's resolution timeline first. Choose **Find similar fixes** to look for related problems with different fingerprints in the same service. This runs on demand. Keyword search and exact history remain available without a provider.

### Optional embedding setup

Apply `alembic upgrade head` before updating the API, grouping worker and outbox worker. Configure the same `ISSUE_EMBEDDING_BASE_URL` and `ISSUE_EMBEDDING_MODEL` on the API and outbox worker. The base URL should include any API version prefix. The worker appends `/embeddings` and expects an OpenAI-compatible response containing one 1,536-dimensional vector. Supply `ISSUE_EMBEDDING_API_KEY` to the worker if required. Use an approved endpoint and redact sensitive data upstream.

With both settings present, starting the outbox worker **automatically backfills existing issues across workspaces**. This may incur provider costs. The input contains the trimmed title and, when present, the first 1,000 characters of the root cause separated by a newline. For example, an input could be

```text
Database pool exhausted
Connections remain checked out after cancelled requests
```

Resolution notes, raw attributes, timestamps and trace IDs have no dedicated fields in the embedding input. Titles and root causes can themselves contain sensitive text. The worker leases one issue at a time, commits before provider I/O and retries failures after a five-minute lease. Title or root-cause edits clear the vector and invalidate in-flight results. Changing the endpoint or model selects a different embedding space and schedules reindexing. Remove the settings and restart the API and worker to disable semantic lookup. Stored vectors remain in PostgreSQL.

`GET /api/v1/issues/{issue_id}/related-fixes` requires a signed-in member. It returns up to five other issues from the same workspace and service with a cosine similarity of at least 0.75. Each result includes its latest non-undone resolution note, resolution date and current status. A reopened issue may still have useful prior fixes. Scores are similarity measures, not probabilities of a correct fix. The query uses exact pgvector distance over the scoped issues. Measure service cardinality and latency before introducing approximate indexing.

The cutoff is provisional. From `server`, run `uv run python -m scripts.check_relevance` with provider settings to compare three synthetic paraphrases with distractors. This sends nine synthetic titles to the configured endpoint and reads no database records. The disposable worker suite uses controlled vectors to check database ranking and access boundaries independently of model quality.

### Annual history

In **Reports**, select a service or all services and expand **Annual issue and incident history**. The initial year is the previous UTC calendar year. This section loads separately from rolling SLO reports and needs no model.

`GET /api/v1/events/reports/annual?year=2025` accepts an optional `service_id`. The report uses a single database snapshot from January 1 inclusive through the next January 1 exclusive. It sums eligible requests, failures and fast completions across counter tiers before calculating percentages. It combines live grouped errors and expired issue counts, ranks the ten most frequent issues and shows their current status. Incident openings and recoveries count separately by transition date. A recovery can belong to an incident opened in a previous year. Missing traffic produces null percentages. Counts reflect retained telemetry and do not prove complete coverage for a year.

## Notification and analysis delivery

### Personal alerts

Apply `alembic upgrade head` before updating the API, issue auditor, incident worker and outbox worker. Sign in to Alerts to view the latest 50 personal notifications and change preferences. The API uses the current active account and dashboard workspace for both `GET /api/v1/notifications` and `PUT /api/v1/notifications/preferences`. The PUT replaces the preferences document. Omitted event types revert to defaults.

| Event | Trigger | In-app default | Email default |
| --- | --- | --- | --- |
| Degradation | Incident opens or escalates | On | On |
| Recovery | Incident resolves | On | Off |
| Regression | Resolved issue automatically reopens | On | Off |

Each transition writes one intent in the same transaction. The outbox worker selects active users in the workspace who existed when the intent was created. It applies preferences at processing time and inserts one row per transition, recipient and enabled channel. Unique delivery keys make retries safe for the inbox. Published in-app rows are the inbox history, so purging those rows also removes notifications.

Email is optional. Set `SMTP_HOST`, `SMTP_PORT` (default 587) and `SMTP_FROM` (bare sender address) in the API and outbox worker environment. Set `SMTP_USERNAME` and `SMTP_PASSWORD` if required by the relay. Restart both processes. The worker requires STARTTLS with certificate validation. When SMTP is unconfigured, new transitions skip email without backfill. Before sending, the worker rechecks workspace, active status and preferences and uses the current account address. Confirm account addresses before enabling SMTP. A suppressed job completes without sending. Each retry uses a stable Message-ID, but SMTP can still deliver duplicates after a crash.

### Shared issue alerts and analysis

Regressions, new fatal issues and the first crossing of ten occurrences enqueue an alert in the same database transaction as issue changes. Overlapping triggers for the same issue in one batch produce one alert. The outbox worker claims jobs with a 90-second lease, then performs I/O outside the database transaction. Delivery failures retry after 5, 10, 20 and 40 seconds. Monitor failed jobs after the fifth attempt. A crash after provider acceptance and before the publish update can cause a duplicate. Published means channel acceptance, including the default log channel. The Twilio adapter requires provider credentials, a sending number and a destination.

AI analysis is disabled by default. Set `ISSUE_AI_MODEL`, `ISSUE_AI_API_KEY` and optionally `ISSUE_AI_BASE_URL` in the worker environment to opt in. The default adapter uses OpenAI-compatible chat completions and JSON output. Other providers can implement `IssueAnalyzer`. Only the issue title, endpoint without query string, method, severity and occurrence count enter the prompt. Titles and paths may contain sensitive data. Redact these upstream before enabling external inference. Analysis runs on new issues and first threshold crossings. No automatic historical backfill runs. AI output cannot change counts, priority, alert decisions or the error-free metric.

## History and verified expiry

The history worker is opt-in. With the worker stopped, raw events remain in PostgreSQL. Apply `alembic upgrade head` before starting updated services. The migration creates reporting views and changes statement triggers. Schedule it during low traffic and take a backup. Downgrade refuses to drop populated rollups or archive manifests.

### Enable the worker

1. Provision a dedicated private S3-compatible bucket. Grant the worker read, write and delete access only to the `events/v1/` prefix. Use an unversioned bucket or configure cleanup for noncurrent versions. Deleting a key alone can leave old versions behind.
2. Set `ARCHIVE_BUCKET` and optionally `ARCHIVE_ENDPOINT` and `ARCHIVE_DAYS` in the worker environment. Use the normal AWS credential chain and region. Keep credentials scoped to the worker. The Compose services share a server environment file, so avoid putting cloud secrets there.
3. From the repository root run `docker compose -f infra/docker-compose.yml --profile history up -d --build history_worker`. For a local process run `uv run --extra archive python -m modules.telemetry.history_worker` from `server`. Only this worker and the restore tool require PyArrow and boto3.

The worker holds one advisory lock per workspace across each pass. It moves at most 4,096 rows per counter tier per pass. It uploads up to 5,000 eligible events from a single UTC day per partition. An idle worker waits a minute. Monitor `history_batch_failed`, oldest eligible raw event, pending manifests, replay key volume and object storage usage. Repeated provider failures leave the source rows in PostgreSQL.

### Retention and replay

- Requests and logs become eligible at seven days. Error and fatal events become eligible at 30 days once assigned to an issue. All ages use occurrence time. Late arrivals enter the next eligible batch.
- An archive contains event, workspace, service and issue IDs, occurrence time, level, request flag, status and duration. It excludes messages, paths, trace IDs, idempotency keys and arbitrary attributes. Each partition uses Parquet with Zstandard compression and a content-addressed key. It supports offline analysis of the retained fields. It cannot reconstruct the original payload.
- Before upload, the worker records a pending manifest. It downloads the object and checks SHA-256, row count and schema. A final transaction locks and compares the projected source rows, stores replay keys and daily issue counts, redacts expired latest issue evidence, verifies the manifest and deletes just those rows. Ordinary correction deletes still subtract counters. Issue titles, fingerprints, resolution notes and other issue metadata have separate lifetimes.
- Objects expire by default 90 days after the newest occurrence in the partition. Daily partitioning can extend an individual record's lifetime by less than one day plus cleanup lag. `ARCHIVE_DAYS` accepts 30 through 3,650 for new partitions. Expiry includes abandoned uploads. Keep the bucket and prefix stable while manifests exist. Remove tenant objects before deleting a workspace, since its manifest rows cascade.
- Replay keys remain in PostgreSQL for 90 days after raw expiry, independent of object retention. Replayed keys are suppressed within the insert transaction. A replay after this window can count again. Monitor this table at sustained ingestion rates.
- Seven-day minute counters move into hourly rows with packed minute fragments for exact rolling windows. After 90 days, hourly totals move into permanent UTC daily counters. Each move deletes source deltas and adds them to the next tier in one statement. New late deltas remain visible immediately. Reports use `metric_minutes` for both current and preceding windows. All-time stats use `metric_totals`. For issue history, add expired counts in `issue_history` to grouped live events. The issue's lifetime count already includes both.

### Inspect and recover a partition

Use a workspace-scoped query to choose a current manifest and measure compressed bytes per event.

```sql
SELECT object_key, row_count, byte_count, byte_count::numeric / row_count AS bytes_per_event
FROM event_archives
WHERE workspace_id = :workspace_id AND verified_at IS NOT NULL
  AND expired_at IS NULL AND expires_at > now()
ORDER BY verified_at DESC LIMIT 20;
```

From `server` run `uv run --extra archive python -m scripts.restore_archive WORKSPACE_UUID OBJECT_KEY recovered.parquet` with database and bucket read access. The command checks the workspace, manifest, checksum, schema and row count before creating a new file. It leaves live ingestion and counters untouched.

Run the complete disposable replay from the repository root.

```sh
docker build --build-arg WITH_ARCHIVE=true -t sentry-history-test server
API_IMAGE=sentry-history-test TEST_HISTORY=1 bash infra/test-workers.sh
```

The replay uses real PostgreSQL, Redis and Parquet with an in-memory object store. It checks exact 7-day and 30-day boundaries, interrupted uploads, corrupted downloads, replay after deletion, late arrivals, redacted evidence, tenant-scoped restore and cleanup. The optional backend archive test also exercises the S3 adapter with a stubbed client.

## Verification and rollout

Run `bash infra/test-workers.sh` from the repository root with Docker and a built API image. Set `API_IMAGE` if the image name differs from `infra-api`. The test creates loopback-only PostgreSQL and Redis containers, migrates up, down and up, then runs the pipeline with simulated notification and AI providers. The delivery replay uses a mocked SMTP transport and simulates a lost worker by expiring its claim. It also checks user preferences, cross-workspace access and duplicate delivery keys.

Before deployment, check existing data for duplicate groups. The migration fails safely if any are present. Review duplicates before merging data.

```sql
SELECT workspace_id, service_id, fingerprint, count(*)
FROM issues
GROUP BY workspace_id, service_id, fingerprint
HAVING count(*) > 1;
```

Schedule a migration window for index creation. Pause old issue workers, run `alembic upgrade head` from the server environment, and deploy the API, consumer, issue worker, incident worker and outbox worker together. Check pending stream entries before changing Redis configuration. Avoid recreating a Redis instance with undrained data. Check outbox status and oldest unpublished age after deployment.

```sql
SELECT event_type, status, count(*), min(created_at)
FROM outbox_events
WHERE status <> 'published'
GROUP BY event_type, status;
```

### Event explorer

Use `GET /api/v1/events?cursor=start&size=100` and pass each returned `next_cursor` as a URL-encoded query parameter, keeping filters unchanged. A null cursor ends the list. This mode reads one extra row and orders by occurrence time and ID. Numbered pages without a cursor still return exact totals for legacy clients. Event reads go directly to PostgreSQL. The old heartbeat-only stream has been removed.

### Pipeline operations

- Use `GET /healthz` for API liveness. Use `GET /readyz` for dependency checks. It returns 503 for database or Redis read failures and when the event stream reaches its configured entry limit. It also rejects traffic at 90% of Redis maxmemory when a limit is configured. The enqueue script checks the same threshold including serialized payloads and an estimated 128 bytes per event. This reserve reduces memory risk without guaranteeing that every allocation will succeed. Redis must allow INFO memory.
- Administrators can inspect `GET /api/v1/pipeline`. Stream depth, capacity and oldest queued age cover the shared stream. The oldest unaudited error, incident evaluation age and outbox counts cover the dashboard workspace. Null ages indicate no matching row. A null incident evaluation age means the workspace has never been evaluated.
- Investigate rising queue age, stale evaluations, old unassigned errors and overdue delivery attempts. These diagnostics show backlog and lag. The workers map records whether any instance of each role completed a poll within 150 seconds, including idle polls. A disabled history worker reads false. Outbox health tracks its issue alert loop. Check delivery backlog separately for other jobs. Each container checks its own progress file. Docker marks stalled workers unhealthy but restart policies only act on process exit.
- Set `OUTBOX_RETENTION_DAYS` on the outbox worker to opt into expiry of published jobs, including inbox messages and shared alert history. The worker deletes up to 1,000 per batch using publication time. Pending, processing and failed rows are preserved. Unset it to keep history indefinitely.
