# Telemetry and service objectives

[Send requests](#structured-request-events) · [Handle retries](#delivery-contract) · [Interpret SLOs](#service-objectives) · [Investigate incidents](#automatic-incidents) · [Find previous fixes](#issues-and-recurrence) · [Manage retention](#history-and-verified-expiry)

## Access

| Caller | Credential | Scope |
| --- | --- | --- |
| Application | `X-API-Key` | Submit events for assigned active services in one workspace |
| Verified user | `Authorization: Bearer <access_token>` | Read workspace telemetry, view fixes and manage personal notifications |
| Admin or owner | Verified user session | Manage services and keys, update issues and inspect [pipeline diagnostics](DEPLOYMENT-RUNBOOK.md#pipeline-diagnostics) |

Create an access key in Settings and save it when displayed. An empty assignment grants no access. The API checks the key, expiry and service assignments in PostgreSQL on each submission. Revocation affects the next lookup. Accepted records still drain.

For console access, see [account setup](../README.md#quickstart) and [verification and password recovery](../client/README.md#account-access). Browse the [OpenAPI schema](../client/openapi.json) for request models.

## Structured request events

Emit one `http.request.completed` event for every completed request, including successes. A plain log contributes to event counts but cannot supply the denominator for request success. Use route templates to avoid capturing customer IDs or query strings.

Save this example as `event.json`. Replace both IDs, set the actual occurrence time and choose a unique key for this request. Use a test service because the sample records a failure.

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

| Field | Rule |
| --- | --- |
| `event_type` | Defaults to `log`. Only `http.request.completed` contributes to request objectives. |
| `occurred_at` | Include a timezone. Omission uses receipt time. Late events count in their original UTC minute. |
| `attributes` | Completions require a method, endpoint, integer status from 200 through 599 and numeric duration from 0 through 86,400,000 ms. |
| `trace_id`, `span_id` | Optional application identifiers. Supply them to correlate a request with other events. |
| `idempotency_key` | Use a stable workspace-unique key of 1–128 characters. Omitting it generates a fresh key on every submission. |

Set `SENTRY_URL` to the API origin, such as `http://localhost:3001`, and supply `SENTRY_INGEST_KEY` through your shell environment. From the directory containing the payload, run

```sh
curl --fail-with-body "$SENTRY_URL/api/v1/events" \
  -H "X-API-Key: $SENTRY_INGEST_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary @event.json
```

For batches, send `POST /api/v1/events/batch` with one to 100 objects in the `events` array. Keep the body under 1 MiB. One malformed or unauthorized record rejects the entire batch before enqueue. See the [HTTP examples](examples/telemetry.http).

## Delivery contract

| HTTP result | Producer action |
| --- | --- |
| 202 | Redis accepted the write. Persistence and issue grouping run asynchronously. |
| 401 | Supply a valid, active, unexpired key. |
| 403 | Check workspace, service assignment and active status for every event. |
| 413 | Reduce the payload size. Split a large batch and keep the event keys. |
| 422 | Correct the payload. The API validates the entire batch before enqueueing. |
| 429 | Back off. The default limit is 200 requests per second per source IP, shared between single and batch requests. |
| 503 or timeout | Retry with bounded exponential backoff and jitter using the original keys. A lost response can follow a successful enqueue. |

A single success returns `queue_id`. A batch returns `accepted_count` and `queue_ids`. On retry, preserve the body and event keys. PostgreSQL deduplicates while the original row or a retained replay key exists. If Redis loses accepted entries before commit, recovery requires the producer to replay them.

Redis rejects a whole batch when it would exceed `EVENT_STREAM_CAPACITY` (default 100,000 entries). At a configured memory limit, the enqueue script reserves 10% headroom and estimates an additional 128 bytes per event beyond the serialized payload. Capacity depends on event size and other Redis use.

### Which requests appear in Events?

Continue sending every completion. The consumer uses the original `occurred_at` UTC minute, including for late arrivals. It keeps a single copy of each accepted key within the deduplication window.

| Input | Stored in Events | Request metrics |
| --- | --- | --- |
| 2xx or 3xx within 500 ms | No | Eligible, successful, within latency target |
| 2xx or 3xx over 500 ms | Yes | Eligible, successful, misses latency target |
| 4xx | No | Client error only |
| 5xx | Yes | Eligible, failed, latency counted independently |
| Other logs | Yes | Event and severity totals only |

Error and fatal levels always retain the event for grouping, including on 2xx, 3xx and 4xx. All inputs contribute to event and severity totals. Routine requests have no stored trace, payload or archive copy. Existing raw rows follow the prior archival policy.

The consumer stores a workspace-scoped key in `expired_event_keys` for each metrics-only request for 90 days from ingestion. The table is shared with archival. Consumers remove expired keys in batches even when archival is disabled. After expiry, a retry can count again. Plan capacity for one key and its indexes per routine request over that period.

Check Reports for request totals and SLOs. To inspect retained evidence, use a verified session with `GET /api/v1/events?cursor=start&size=100`. Pass the URL-encoded `next_cursor` with unchanged filters until it is null. If an expected retained event is missing, inspect [queue progress](DEPLOYMENT-RUNBOOK.md#pipeline-diagnostics) before resubmitting.

## Service objectives

The rolling 30-day report includes 2xx, 3xx and 5xx completions. It reports 4xx separately. With no eligible requests, percentages are unknown.

| Objective | Default | Bad request |
| --- | --- | --- |
| Success | At least 99.9% | HTTP 5xx |
| Latency | At least 95% within 500 ms | Eligible request over 500 ms |

Admins can set `success_target` and `latency_target` per service. Use percentages strictly between 0 and 100 with up to three decimal places. Set a field to null to restore its default. The latency boundary stays at 500 ms. Workspace totals use the defaults and sum request counts before calculating percentages.

`GET /api/v1/events/reports` accepts `period=24h`, `7d` or `30d` (default), plus optional `service_id` and `environment`. Each period is compared with the preceding period of equal length. Latency percentiles are histogram bounds. Compliance at 500 ms uses an exact counter.

### Error budget burn

Divide the bad request fraction by the allowed fraction. At 99.9% success, 10,000 eligible requests allow 10 failures. Twelve failures consume 120% of that budget. A window with 1% failures burns the allowance at 10× the target rate.

Both windows for a rule must meet its threshold. Critical takes precedence.

| Severity | Short window | Long window | Burn in each |
| --- | --- | --- | --- |
| Critical | 5 minutes | 60 minutes | ≥ 14.4× |
| Warning | 30 minutes | 6 hours | ≥ 6× |

### Automatic incidents

Reports include the current partial minute. The evaluator runs ten seconds after each UTC minute boundary and uses completed minutes. Ingestion backlog and sparse traffic can therefore explain differences between reports and incident state.

- **Open.** Require an active service, at least one eligible request in the last minute and at least 100 in five minutes. Open one incident per service and objective on a breach.
- **Escalate.** A warning can become critical. The incident retains its original target and peak severity.
- **Recover.** Five consecutive healthy checks resolve the incident. Missing traffic, skipped minutes, inactivity and renewed breaches interrupt the streak. After initialization the worker replays at most five completed minutes per tick.
- **Pause.** Deactivation blocks new submissions and pauses open incidents. Reactivation resumes evaluation. A pause does not count toward recovery.

The incident service name opens its reports. Each incident lists up to three related issues ranked by matching requests in the five minutes before opening. Success incidents count HTTP 5xx responses. Latency incidents count eligible requests over 500 ms. Links require a retained request event assigned to an issue on that service. Matches can appear after grouping and disappear after archival. They show which requests contributed to the breach without establishing a root cause.

Query `GET /api/v1/incidents?status=active` with optional `service_id`. Use `paused` or `resolved` for other states. Advance `offset` by 50 while `has_more` is true.

## Issues and recurrence

The auditor groups error and fatal events by workspace, service and fingerprint. A service can breach its latency objective without emitting errors. Resolving an issue records a fix. Incident recovery depends on observed request performance.

| Action | Behavior |
| --- | --- |
| Resolve | An admin or owner can add a note of up to 2,000 characters. |
| Undo | The resolving user has ten seconds to reverse the latest resolution. The reversal remains in history. |
| Reopen | An administrator can reopen a resolved issue later. |
| Automatic regression | Five distinct occurrences after resolution within ten minutes reopen the issue. Late arrivals use event time. |

`GET /api/v1/issues/{issue_id}/activity` returns the current issue version, permissions and up to five changes, newest first. While `has_more` is true, pass the oldest returned version as `before` to fetch the next page. The cursor is exclusive. The console fetches older entries automatically when the timeline has room or you scroll near the bottom.

POST to the same path with the current issue version and action. On 409, reload before retrying. The issue version stays the same across pages unless someone changes the issue.

### Issue analysis

**Observed behavior** uses the occurrence count and available evidence from the latest sample. Treat the possible root cause, impact and recommendations as hypotheses to check against traces and resolution notes. Analysis does not affect SLO decisions.

Set `ISSUE_AI_MODEL` on both the issue auditor and the outbox worker. The auditor queues analysis when it creates an issue or the lifetime count first reaches ten. The outbox worker calls the configured `ISSUE_AI_BASE_URL` with the model and optional `ISSUE_AI_API_KEY`. Review the data before enabling this feature. The provider receives the issue title, endpoint without its query string, method, severity and occurrence count. The title can contain text from the original log.

### Related fixes

Start with the issue’s own timeline. **Find similar fixes** queries `GET /api/v1/issues/{issue_id}/related-fixes` for up to five other issues in the same workspace and service. The cosine similarity cutoff is 0.75. Check the latest valid resolution note and current status before applying a fix.

**Enabling embeddings starts a provider backfill across workspaces.** Review costs and redact sensitive text first. The input contains the trimmed title and up to 1,000 characters of root cause. Configure matching `ISSUE_EMBEDDING_BASE_URL` and `ISSUE_EMBEDDING_MODEL` on the API and outbox worker. The worker appends `/embeddings` and expects one 1,536-dimensional vector. Supply `ISSUE_EMBEDDING_API_KEY` if required.

Changing the endpoint or model schedules reindexing. Remove the settings and restart both processes to disable semantic lookup. Stored vectors remain. Keyword search and exact history work without a provider.

### Dashboard and reports

The Dashboard refreshes `GET /api/v1/dashboard/overview` every minute while visible and again when the tab becomes visible. The same snapshot supplies 24 hourly intervals of eligible traffic and HTTP 5xx rates when the last day has traffic. A gap in the rate means there were no eligible requests. The summary uses rolling 30-day request totals across services. Each service is evaluated against its own targets. The budget list highlights the five lowest remaining success budgets. Active incidents and recent open issues each show up to five entries. The last evaluation time comes from the SLO worker. The refresh time records when the browser received the snapshot.

In Reports, select a service to see its targets. The Reliability view compares two equal windows. The charts share one report response. Switch between 5xx rates and counts, total events and error events (including fatal), or request success and latency compliance. Trend timestamps use occurrence time. Focus a chart and use the arrow keys to inspect intervals. Each service has separate budgets for server failures and requests above 500 ms. Expand Current error budget burn to inspect the latest alert windows, independent of the report period.

### History

Open **Reports → History**. The initial view covers 30 UTC dates including today. Select a service and click the date range for presets or custom dates. Both dates are inclusive. Clear returns to the 30-day overview for the selected service. The URL preserves dates and service. Question text stays out of the URL.

The question field recognizes common English phrases and service names. Check the displayed filters before using the answer. It handles one question at a time.

| Example | Interpretation |
| --- | --- |
| Summarize reliability in 7 days | Today and the previous six UTC dates |
| Summarize Checkout reliability during the first week of January 2025 | January 1–7 for the matching service |
| Incidents last month | Openings and recoveries during the previous calendar month |
| Most frequent issues last week | Occurrences from the previous Monday through Sunday |
| Previous fixes | Latest valid notes on issues with occurrences in the selected period |
| Have we seen payment gateway timeouts before? | Keyword search with optional semantic matching |

The console calls `POST /api/v1/events/reports/history` with `start`, `end`, optional `service_id`, an intent and optional search terms. The API rejects reversed dates, future dates, queries longer than 500 characters and intervals longer than one calendar year. Calendar summaries use retained request counters and combine live issue occurrences with archived daily counts. The response includes up to ten recent incident transitions and ten ranked issues. Openings and recoveries are counted independently. For intervals of at most 182 days with prior traffic, rate changes compare the preceding equal period. Trends use daily buckets up to 45 days and calendar months thereafter.

Issue searches return up to ten matches. Status and the latest recorded resolution reflect the current issue record. The fix may fall outside the selected period. With [embeddings](#related-fixes) configured, search sends the topic to the provider. Avoid sensitive text. A provider failure falls back to keywords.

Optional text generation requires `HISTORY_AI_MODEL` on the API. It uses `ISSUE_AI_BASE_URL` and `ISSUE_AI_API_KEY` for a chat-completions endpoint. Only the intent and aggregate numbers are sent for summary and incident questions. The UI labels generated text and displays the underlying evidence. Without this setting or on a provider error, the console summarizes the counts directly.

The earlier `GET /api/v1/events/reports/annual` and `POST /api/v1/events/reports/annual/search` endpoints remain available for calendar-year clients.

## Notifications

Users manage preferences in Alerts. `PUT /api/v1/notifications/preferences` replaces the document. Omitted event types revert to defaults.

| Transition | Inbox | Email |
| --- | --- | --- |
| Incident opens or escalates | On | On |
| Incident resolves | On | Off |
| New issue group created | On | Off |
| Issue automatically reopens | On | Off |

Each new issue group generates one notification. Repeated events in an open group do not generate another personal alert. New notifications link to their incident or issue.

The bell and Alerts page share the latest 50 entries from `GET /api/v1/notifications`. The unread count includes all retained entries for the signed-in user. Opening the inbox leaves the count unchanged. Selecting a message marks it read in place. The arrow marks it read and opens its destination. Use `PUT /api/v1/notifications/{item_id}/read` or `PUT /api/v1/notifications/read-all` to persist read state.

Run the outbox worker to deliver new notifications. After delivery or a read-state change, Redis Pub/Sub signals the recipient’s authenticated `GET /api/v1/notifications/stream` connection. The API sends `data: changed` on subscription and on each signal. The browser groups signals received within 250 ms into one inbox refresh. The stream carries no notification content.

The API sends a heartbeat after 12 idle seconds and closes the stream after about five minutes to recheck credentials. The browser retries after five seconds. Even with a healthy stream, visible tabs refresh the inbox every 30 seconds. Returning to a hidden tab triggers an immediate refresh.

Configure `SMTP_HOST`, `SMTP_PORT` (default 587), `SMTP_FROM` and any required credentials for STARTTLS. Without SMTP, new transitions skip email and receive no backfill. The outbox rechecks recipient eligibility. A crash after provider acceptance may cause duplicate email.

New fatal issues, regressions and the first crossing of ten occurrences also generate shared alerts. The default channel logs them. Delivery retries after 5, 10, 20 and 40 seconds. Inspect failed jobs after the fifth attempt.

Published rows include inbox and shared alert history. Set `OUTBOX_RETENTION_DAYS` only if their expiry is intended. Unset it to retain history. Pending, processing and failed jobs remain.

## History and verified expiry

The history worker is opt-in. With the worker stopped, raw events remain in PostgreSQL.

### Enable the worker

1. Provision a dedicated private S3-compatible bucket. Grant the worker read, write and delete access only to the `events/v1/` prefix. Use an unversioned bucket or configure cleanup for noncurrent versions. Deleting a key alone can leave old versions behind.
2. Set `ARCHIVE_BUCKET` and optionally `ARCHIVE_ENDPOINT` and `ARCHIVE_DAYS` in the worker environment. Use the normal AWS credential chain and region. Keep credentials scoped to the worker. The Compose services share a server environment file, so avoid putting cloud secrets there.
3. From the repository root run `docker compose --env-file server/.env -f infra/docker-compose.yml --profile history up -d --build history_worker`. For a local process run `uv run --extra archive python -m modules.telemetry.history_worker` from `server`. Only this worker and the restore tool require PyArrow and boto3.

The worker holds one advisory lock per workspace across each pass. It moves at most 4,096 rows per counter tier per pass. It uploads up to 5,000 eligible events from a single UTC day per partition. An idle worker waits a minute. Monitor `history_batch_failed`, oldest eligible raw event, pending manifests, replay key volume and object storage usage. Repeated provider failures leave the source rows in PostgreSQL.

### Retention and replay

- Retained requests and logs become eligible at seven days. Error and fatal events become eligible at 30 days once assigned to an issue. All ages use occurrence time. Late arrivals enter the next eligible batch.
- An archive contains event, workspace, service and issue IDs, occurrence time, level, request flag, status and duration. It excludes messages, paths, trace IDs, idempotency keys and arbitrary attributes. Each partition uses Parquet with Zstandard compression and a content-addressed key. It supports offline analysis of the retained fields. It cannot reconstruct the original payload.
- Before upload, the worker records a pending manifest. It downloads the object and checks SHA-256, row count and schema. A final transaction locks and compares the projected source rows, stores replay keys and daily issue counts, redacts expired latest issue evidence, verifies the manifest and deletes just those rows. Ordinary correction deletes still subtract counters. Issue titles, fingerprints, resolution notes and other issue metadata have separate lifetimes.
- Objects expire by default 90 days after the newest occurrence in the partition. Daily partitioning can extend an individual record's lifetime by less than one day plus cleanup lag. `ARCHIVE_DAYS` accepts 30 through 3,650 for new partitions. Expiry includes abandoned uploads. Keep the bucket and prefix stable while manifests exist. Remove tenant objects before deleting a workspace, since its manifest rows cascade.
- Archived event replay keys remain in PostgreSQL for 90 days after raw expiry, independent of object retention. Replayed keys are suppressed within the insert transaction. A replay after this window can count again. Monitor this table at sustained ingestion rates.
- Seven-day minute counters move into hourly rows with packed minute fragments for exact rolling windows. After 90 days, hourly totals move into permanent UTC daily counters. Each move deletes source deltas and adds them to the next tier in one statement. New late deltas remain visible immediately. Reports use `metric_minutes` for both current and preceding windows. All-time stats use `metric_totals`. For issue history, add expired counts in `issue_history` to grouped live events. The issue's lifetime count already includes both.

### Inspect and recover a partition

In psql, set the variable with `\set workspace_id YOUR_WORKSPACE_UUID` before selecting a verified partition.

```sql
SELECT object_key, row_count, byte_count, byte_count::numeric / row_count AS bytes_per_event
FROM event_archives
WHERE workspace_id = :'workspace_id' AND verified_at IS NOT NULL
  AND expired_at IS NULL AND expires_at > now()
ORDER BY verified_at DESC LIMIT 20;
```

From `server` run `uv run --extra archive python -m scripts.restore_archive WORKSPACE_UUID OBJECT_KEY recovered.parquet` with database and bucket read access. The command checks the workspace, manifest, checksum, schema and row count before creating a new file. It leaves live ingestion and counters untouched.
