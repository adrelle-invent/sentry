# Architecture

AD. Sentry accepts application events over HTTP. It tracks the success and latency of requests that applications report. An outage that stops all telemetry needs an independent availability signal.

```mermaid
flowchart TD
    Producer[Application] -->|Request completions and logs| API[FastAPI]
    Console[React console] -->|Session and queries| API
    API -->|Authorization and reports| DB[(PostgreSQL)]
    API -->|Enqueue| Stream[(Redis events stream)]
    Stream --> Consumer[Event consumer]
    Consumer -->|Events and transactional counters| DB
    DB --> Auditor[Issue auditor]
    DB --> Evaluator[Incident evaluator]
    Auditor -->|Issues and alert jobs| DB
    Evaluator -->|Incidents and notification jobs| DB
    DB --> Outbox[Outbox worker]
    Outbox -->|Personal inbox| DB
    Outbox -->|Delivery| PubSub[Redis Pub/Sub]
    API -->|Read state change| PubSub
    PubSub -->|Recipient signal| API
    API -->|Inbox SSE| Console
    Outbox -->|Optional delivery| Provider[External providers]
    DB --> History[Optional history worker]
    History -->|Verified partitions| Bucket[Object storage]
```

The [React console](../client/src/routes/index.tsx) and producers share the [FastAPI application](../server/main.py). User sessions authorize dashboard operations. Service-scoped keys authorize submissions.

## Follow a request

1. The [API](../server/main.py) validates the payload and checks the producer key against its workspace and service grants. The [Redis enqueue script](../server/core/cache.py) applies rate, memory and queue limits to the batch.
2. HTTP 202 acknowledges enqueue. The [consumer](../server/modules/telemetry/worker.py) validates stream entries and [selects evidence to retain](TELEMETRY-PIPELINE.md#which-requests-appear-in-events). It commits raw evidence, replay keys and UTC minute counters together before acknowledging Redis.
3. The [incident worker](../server/modules/telemetry/incident_worker.py) checks completed minutes against success and latency objectives. It delays evaluation when older events remain queued. A shared queue can delay multiple workspaces.
4. Independently, the [issue auditor](../server/modules/telemetry/issue_auditor.py) groups error and fatal events by service and fingerprint. A single issue can recur across incidents. A latency incident can open even when no error event exists.
5. The [outbox worker](../server/modules/telemetry/outbox_worker.py) processes persisted jobs, including notifications and optional historical indexing. The [history worker](../server/modules/telemetry/history_worker.py) handles optional compaction and archival.

The worker takes transaction-scoped advisory locks in sorted order to serialize conflicting deliveries across both paths. Each consumer can hold up to 500 key locks per normal batch. Check PostgreSQL lock capacity before increasing batch size or concurrency. Scaling the consumer does not reduce HTTP or Redis traffic.

## Console updates

| View | How it stays current |
| --- | --- |
| Notification bell and personal alerts | One authenticated [SSE connection](TELEMETRY-PIPELINE.md#notifications) per console tab. A signal prompts the browser to fetch the inbox and unread count. |
| Dashboard | Refreshes every minute while visible and when the tab becomes visible. |
| Incidents | Refreshes the selected page every minute while mounted. |
| Issues, Events and Reports | Load on demand. Receiving a notification leaves the current investigation in place. |

The [inbox publisher](../server/modules/telemetry/services/inbox_stream.py) uses Redis Pub/Sub. These signals can be lost during a disconnect. PostgreSQL retains the inbox and read state, so the [console](../client/src/lib/useInbox.ts) can catch up on the next successful refresh. The ingestion queue uses a separate Redis Stream.

## Failure boundaries

| Interruption | Consequence |
| --- | --- |
| Redis loses queued data | Accepted events can be lost before database persistence. |
| Consumer stops before commit | Pending entries can be reclaimed by another consumer. |
| Consumer stops after commit but before acknowledgment | Replay uses workspace-scoped idempotency keys to avoid duplicate counts. |
| Incident evaluation falls behind | Catch-up is bounded. Gaps break the recovery streak. |
| A delivery provider fails | Inspect the outbox for delayed retries and failed jobs. |

## Where data lives

| Purpose | Tables | Behavior |
| --- | --- | --- |
| Workspace access | `workspaces`, `users`, `user_accounts` | Users belong to a workspace. Session versions allow account changes to invalidate outstanding tokens. |
| Service configuration | `services`, `access_keys`, `access_key_services` | A key grants access to selected services. Deactivation preserves existing telemetry. |
| Ingestion | `events`, `service_metrics`, `expired_event_keys` | Retained rows update counters through insert triggers. For routine completions, a bulk statement claims replay keys and increments counters only for fresh keys. |
| Error investigation | `issues`, `issue_activity` | Service fingerprints group repeated failures. Activity records preserve resolution history. |
| SLO monitoring | `incidents`, `slo_evaluations` | One unresolved incident per workspace, service and objective. The evaluation cursor belongs to the workspace. |
| Delivery | `outbox_events` | Persisted jobs track attempts and delivery state. Published history expires only when configured. |
| Optional history | `metrics_hour`, `metrics_day`, `issue_history`, `event_archives`, `expired_event_keys` | Compaction, archival and replay protection preserve reporting after raw data expires. |

See [telemetry models](../server/modules/telemetry/models), [tenancy](../server/modules/tenancy/models.py) and [users](../server/modules/users/models.py).

[Alembic revisions](../server/alembic/versions) define triggers, indexes and history views that are absent from the ORM. For a schema change, follow the [migration workflow](DEVELOPMENT.md#database-changes).

### Why counters use slots

Writers can contend on a single service-minute row. PostgreSQL assigns each connection one of eight slots using its backend process ID. The event stores the slot so a correction on another connection reverses the same counts. Sum across slots before computing percentages. For longer windows, include compacted data through the reporting views.

## Scope and limits

This project measures application-reported request completions. It accepts trace IDs for correlation. It does not discover service dependencies, instrument hosts or independently measure uptime.

- **Durability.** A consumer crash and a Redis data loss have different consequences. The [recovery benchmark](TELEMETRY-BENCHMARK.md) tests the former. Measure queue loss separately before offering durability guarantees.
- **Scale.** Current benchmarks use four service fingerprints. Test skewed traffic, many distinct errors and longer report windows before sizing a deployment.
- **External integrations.** Local tests use controlled provider responses. Verify real mail delivery, object retention and embedding quality with representative data before enabling them.

See [pipeline diagnostics](DEPLOYMENT-RUNBOOK.md#pipeline-diagnostics) to investigate delays.
