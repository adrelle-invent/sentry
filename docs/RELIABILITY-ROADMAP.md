# AD. Sentry reliability project

Build an application observability system to learn distributed processing and reliability engineering. The central exercise is to follow a request failure from ingestion through detection, investigation, resolution and recurrence. A developer facing a repeat failure should be able to find the previous cause and fix immediately.

This document describes the working tree and the intended design separately. The [pipeline guide](TELEMETRY-PIPELINE.md) describes today's producer contract. The [benchmark report](TELEMETRY-BENCHMARK.md) records the existing measurements.

## Scope

Prioritize sustained end-to-end throughput first and reliable processing under failure second. Keep SLO-based incident management in the core project. Run incident evaluation asynchronously against aggregated counters so ingestion never waits for an incident decision or notification.

A service level objective (SLO) sets an internal target for request success or latency. An incident opens when the service consumes its error budget too quickly, potentially before it misses the 30-day objective. A service level agreement (SLA) defines a commitment to a customer and any consequences for missing it.

Applications send structured HTTP completions and logs directly. Keep trace IDs for correlation when supplied. Defer SDKs, distributed tracing, dependency maps, host monitoring, arbitrary alert rules and contractual SLA management. A silent application can emit zero completions during an outage. Show unknown when there is no eligible traffic.

| Record | Meaning | Where to look |
| --- | --- | --- |
| Event | One observed request or log | Logs, with trace lookup |
| Issue | One recurring error identity within a workspace and service | Issues, filtered by Open, Resolved or All |
| Resolution | A recorded fix at a point in time | Issue detail and activity history |
| Incident | One period of degraded service for an objective | Incidents and service detail |
| Alert | A notification of a meaningful transition | Alerts and individual notification preferences |

Keep Dashboard for current health. Add service objectives to service detail. Start historical exploration inside Issues. Extend Reports with historical insights when cross-service and period comparisons become useful. A separate archive browser can wait.

## Implementation assessment

| Area | Present in the working tree | Remaining work |
| --- | --- | --- |
| [HTTP ingestion](../server/modules/telemetry/router.py) | Service-scoped API keys, single and batch routes, schema validation, whole-batch rejection and mixed-batch tests | Count rejections separately from worker discards |
| [Event processing](../server/modules/telemetry/worker.py) | Redis consumer groups, PostgreSQL persistence and deduplication, pending work recovery | Quantify loss and recovery under faults and profile the replay key index at scale |
| [Issue grouping](../server/modules/telemetry/services/issue_service.py) | Grouping, status filters, versioned resolution history, admin controls and automatic regressions | Measure grouping performance at high fingerprint cardinality |
| [Metrics](../server/modules/telemetry/services/metrics.py) | Transactional counter slots, per-service objectives, shared burn signals, scheduled [incident evaluation](../server/modules/telemetry/services/incidents.py), timelines, reports and durable rollups | Measure historical report costs across many services |
| [History](../server/modules/telemetry/history_worker.py) | Opt-in verified Parquet archives, UTC rollups, issue counts and replay protection | Validate a real storage provider and measure retained bytes per event |
| [Delivery](../server/modules/telemetry/outbox_worker.py) | Transactional incident and regression notifications, personal preferences, in-app and SMTP delivery, shared log and Twilio issue alerts | Validate real SMTP delivery and tune thresholds with representative traffic |
| [Historical search](TELEMETRY-PIPELINE.md#past-fixes-and-calendar-year-reports) | Optional background embeddings, same-service related fixes, keyword fallback and UTC calendar-year reports | Calibrate the similarity cutoff with a chosen provider and measure query latency |

## Target architecture

```text
Application -> FastAPI -> Redis stream -> event workers -> PostgreSQL
                                                           |
                         +---------------------------------+----------------+
                         |                                 |                |
                  issue grouping                    minute counters    archive worker
                         |                                 |                |
                  issue activity                    SLO evaluator      object storage
                         |                                 |
                         |                             incidents
                         +------------> outbox <-----------+
                                          |
                                    delivery worker
```

Keep the current stack while profiling. Implement new workers as jobs in the existing backend where practical. Scope reads, writes, jobs and similarity queries to authorized workspaces and services. Test with two workspaces sharing the same fingerprint and trace ID.

### Ingestion and failure boundaries

Keep the existing whole-batch validation contract for the first iteration. Include the failing record index and field in validation feedback. Count rejected records separately from worker discards. Partial acceptance remains an option if producers need it. Changing it requires explicit per-record retry semantics.

A 202 acknowledges enqueue. Redis loss before persistence can lose accepted records. Producers should keep stable idempotency keys across retries. Verify that retries do not double-count events, metrics or regressions. Authorization requires one PostgreSQL permission lookup per request before enqueue. Track queue depth, oldest pending age, rejections and worker discards alongside ingestion latency.

### Issue lifecycle and historical retrieval

1. Group errors by workspace, service and fingerprint. Show status and activity to all authorized viewers. Restrict Resolve, Undo and Reopen to admins in both API and UI.
2. Resolve with an optional note. Offer Undo for 10 seconds and keep manual Reopen in a secondary menu. Append each action with time, actor and reason. Guard against undoing a superseded resolution.
3. Keep subsequent occurrences visible. Automatically reopen once five distinct occurrences after the latest resolution fall within a rolling ten-minute interval. Use occurrence time and handle out-of-order delivery. Serialize transitions per issue and write one regression activity and notification intent in the same transaction. Regression is an indicator on an open issue.
4. Show the same issue's previous fixes first. For related issues, asynchronously embed title and optional root cause when they change. Retrieve authorized neighbors, exclude the current issue and attach dated resolution notes. Preserve keyword search and history if embedding generation fails.
5. For “What happened last year?” query dated rollups and incident history. Sum numerators and denominators before computing percentages. Generate optional prose from those results. For “Has this happened before?” use fingerprint history first and semantic matches second.

### Service objectives and incidents

Use one evaluator. Store optional success and latency compliance percentages per service. Default to 99.9% request success and 95% within 500 ms over 30 days. Keep the 500 ms boundary fixed to match the exact counter. Eligible requests are 2xx, 3xx and 5xx. Report 4xx separately. Keep the objective values used for each incident.

For each objective, divide the observed fraction of bad requests by the allowed fraction. Require targets strictly between 0% and 100%. For example, 1% failures at a 99.9% success target burns budget at 10×.

| Shared rule | Long window | Short window | Required burn in both |
| --- | --- | --- | --- |
| Critical | 1 hour | 5 minutes | ≥ 14.4× |
| Warning | 6 hours | 30 minutes | ≥ 6× |

Maintain one active incident per workspace, service and objective. Escalate the existing incident when both rules fire. Missing data cannot prove recovery. The initial policy requires fresh traffic, 100 eligible requests in five minutes and five consecutive below-threshold evaluations for recovery. Revisit these defaults with representative traffic before configuring external email. Keep issues independent of incidents.

Use the existing outbox for degradation, recovery and regression. Store per-user preferences by event type and channel. Default in-app on for all three and email on for degradation only. Deduplicate by transition, recipient and channel. Account for possible duplicate external delivery after a worker crash. Fatal and lifetime-count triggers remain shared only. Regression can reach both the shared channel and a personal inbox.

### Retention and archival

| Data | Default retention with history enabled |
| --- | --- |
| Raw requests and logs | 7 days in PostgreSQL |
| Raw errors | 30 days in PostgreSQL |
| Redacted event partitions | 90 days total from occurrence, configurable |
| Minute and hourly service counters | 7 and 90 days respectively |
| Daily service counters and per-issue counts | Long-term |
| Issues, bounded redacted samples, resolutions and incidents | Long-term with their workspace |

The [history worker](TELEMETRY-PIPELINE.md#history-and-verified-expiry) is opt-in. It checks the downloaded checksum, schema and row count before expiring the source rows. Replay keys survive for 90 days after raw expiry. Normal corrections still subtract counts. Minute fragments in hourly rows preserve exact report boundaries until daily compaction. Measure compressed bytes per event before extending object retention.

## Implementation sequence

| Phase | Deliverable | Evidence to move on |
| --- | --- | --- |
| 0. Throughput and recovery | Reproduce the isolated k6 baseline, profile the limiting stage, then test malformed inputs and worker restarts | Record hardware, offered and accepted rates, drain time, rejects and final counts. Reconcile retries and document any loss |
| 1. Issue recovery (implemented) | Resolve, undo, reopen, notes, history and exact recurrence | Four events stay resolved. A fifth in-window reopens once. Duplicate, stale, concurrent and unauthorized actions pass tests |
| 2. Reliability monitoring (implemented) | Service overrides, shared burn rules and incident timeline | [Concurrent replay](../server/scripts/validate_incidents.py) covers low traffic, escalation, target changes, independent objectives, missing minutes, recovery and recurrence |
| 3. Delivery (implemented) | In-app and email preferences through the outbox | [Delivery replay](../server/scripts/validate_notifications.py) checks recipient isolation, duplicate fanout, expired lease reclamation and simulated SMTP failure and retry |
| 4. History (implemented) | Durable rollups, verified archives and expiry | [History replay](../server/scripts/validate_history.py) compares rolling reports and issue totals, restores verified partitions and exercises upload failure, late events and replay |
| 5. Similar fixes and reports (implemented) | Contextual vector retrieval and annual summaries | [Insights replay](../server/scripts/validate_insights.py) checks scoped pgvector ranking using controlled vectors and verifies a year without raw events. [Model evaluation](../server/scripts/check_relevance.py) requires a configured provider |
| 6. Console access (implemented) | Verified sign-in, role guards, administrator resets and local log verification | [Authentication replay](../server/scripts/validate_auth.py) checks one-time verification, role boundaries and session invalidation |

### Scaling experiment across phases

The recorded tuned run accepted 4,917 events/s and processed **4,846 events/s through drain** for two million events across four repeated fingerprints. The short burst accepted 7,609 events/s. The default long run rejected 8.385% of batches. These figures describe the documented local runs. Database settings and retry configuration varied together.

Reproduce the baseline first. Hold the workload and retry policy fixed while changing one variable at a time. Repeat after each phase. Increase load toward **10,000 sustained events/s** and explore higher rates only after measurements justify it.

- Record offered, accepted, persisted and fully grouped throughput separately. Include HTTP p95/p99, queue growth, pending age, drain time, CPU, memory and database I/O.
- Test high fingerprint cardinality, uneven workspace load, a 10× burst, slow PostgreSQL, Redis interruption and worker termination mid-batch.
- Claim sustained capacity only for a stated duration and workload with stable backlog, no unexplained losses and reconciled persisted rows, counters and grouped errors. Report retries, duplicates and rejections separately.
- Profile the limiting stage before changing databases, queues or deployment topology.
