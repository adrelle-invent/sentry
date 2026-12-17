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
    Outbox -->|Optional delivery| Provider[External providers]
    DB --> History[Optional history worker]
    History -->|Verified partitions| Bucket[Object storage]
```

## Follow a request

1. The [API](../server/main.py) validates the payload and checks the producer key against its workspace and service grants. The [Redis enqueue script](../server/core/cache.py) applies rate, memory and queue limits to the batch.
2. HTTP 202 acknowledges enqueue. The [consumer](../server/modules/telemetry/worker.py) validates stream entries, persists events and acknowledges them after commit. PostgreSQL updates metric counters in the same transaction.
3. The [incident worker](../server/modules/telemetry/incident_worker.py) checks completed minutes against success and latency objectives. It delays evaluation when older events remain queued. A shared queue can delay multiple workspaces.
4. Independently, the [issue auditor](../server/modules/telemetry/issue_auditor.py) groups error and fatal events by service and fingerprint. A single issue can recur across incidents. A latency incident can open even when no error event exists.
5. The [outbox worker](../server/modules/telemetry/outbox_worker.py) processes persisted jobs, including notifications and optional historical indexing. The [history worker](../server/modules/telemetry/history_worker.py) handles optional compaction and archival.

## Failure boundaries

| Interruption | Consequence |
| --- | --- |
| Redis loses queued data | Accepted events can be lost before database persistence. |
| Consumer stops before commit | Pending entries can be reclaimed by another consumer. |
| Consumer stops after commit but before acknowledgment | Replay uses workspace-scoped idempotency keys to avoid duplicate counts. |
| Incident evaluation falls behind | Catch-up is bounded. Gaps break the recovery streak. |
| A delivery provider fails | Inspect the outbox for delayed retries and failed jobs. |

The [React routes](../client/src/routes/index.tsx) share a [client HTTP layer](../client/src/lib/http.ts). Console users authenticate with a workspace session. Applications use service-scoped keys. Both access the same [API contract](API-CONTRACT.md).

See [pipeline behavior](TELEMETRY-PIPELINE.md), [runtime diagnostics](RELIABILITY-AND-LOGGING.md) and [local topology](../infra/docker-compose.yml).
