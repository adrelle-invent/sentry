# AD. Sentry reliability project

The goal is to learn how to measure request success and latency at scale, detect a sustained SLO breach and follow it through recovery. Finding a previous fix helps investigate a recurring problem.

See the [current architecture](ARCHITECTURE.md) for component boundaries and the [pipeline guide](TELEMETRY-PIPELINE.md) for the producer contract and operational policies.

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

## Design decisions

Keep the current stack while profiling. Scope reads, writes, background jobs and similarity queries to authorized workspaces and services. Keep ingestion independent of external notification and AI providers.

- [Delivery contract](TELEMETRY-PIPELINE.md#delivery-contract). Accept the Redis durability trade-off and verify that producer retries preserve event and metric counts.
- [Issue lifecycle](TELEMETRY-PIPELINE.md#issue-resolution-and-regression). Preserve previous fixes and distinguish recurrence from manual reopening.
- [Service objectives](TELEMETRY-PIPELINE.md#starter-service-objectives). Use shared burn rules with per-service targets. Missing traffic cannot establish recovery.
- [History](TELEMETRY-PIPELINE.md#history-and-verified-expiry). Keep archiving optional. Use dated rollups for totals and similarity search for related fixes.

## Milestones and verification

| Phase | Deliverable | Verification |
| --- | --- | --- |
| 0. Throughput and recovery (ongoing) | Reproduce the isolated k6 baseline, profile the limiting stage, then test malformed inputs and worker restarts | Record hardware, offered and accepted rates, drain time, rejects and final counts. Reconcile retries and document any loss |
| 1. Issue recovery (implemented) | Resolve, undo, reopen, notes, history and exact recurrence | Four events stay resolved. A fifth in-window reopens once. Duplicate, stale, concurrent and unauthorized actions pass tests |
| 2. Reliability monitoring (implemented) | Service overrides, shared burn rules and incident timeline | [Concurrent replay](../server/scripts/validate_incidents.py) covers low traffic, escalation, target changes, independent objectives, missing minutes, recovery and recurrence |
| 3. Delivery (implemented) | In-app and email preferences through the outbox | [Delivery replay](../server/scripts/validate_notifications.py) checks recipient isolation, duplicate fanout, expired lease reclamation and simulated SMTP failure and retry |
| 4. History (implemented) | Durable rollups, verified archives and expiry | [History replay](../server/scripts/validate_history.py) compares rolling reports and issue totals, restores verified partitions and exercises upload failure, late events and replay |
| 5. Similar fixes and reports (implemented) | Contextual vector retrieval and annual summaries | [Insights replay](../server/scripts/validate_insights.py) checks scoped pgvector ranking using controlled vectors and verifies a year without raw events. [Model evaluation](../server/scripts/check_relevance.py) requires a configured provider |
| 6. Console access (implemented) | Verified sign-in, role guards, password changes and local log verification | [Authentication replay](../server/scripts/validate_auth.py) checks one-time verification, role boundaries and session invalidation |

### Scaling experiment across phases

Use the [benchmark scenarios](TELEMETRY-BENCHMARK.md) for a resource-limited baseline, an offered-load comparison, consumer crash recovery and a separate PostgreSQL contention experiment.

Reproduce the baseline first. Hold the workload and retry policy fixed while changing one variable at a time. Repeat after each phase. Increase load toward **10,000 sustained events/s** and explore higher rates only after measurements justify it.

- Record offered, accepted, persisted and fully grouped throughput separately. Include HTTP p95/p99, queue growth, pending age, drain time, CPU, memory and database I/O.
- Test high fingerprint cardinality, uneven workspace load, a 10× burst, slow PostgreSQL, Redis interruption and worker termination mid-batch.
- Claim sustained capacity only for a stated duration and workload with stable backlog, no unexplained losses and reconciled persisted rows, counters and grouped errors. Report retries, duplicates and rejections separately.
- Profile the limiting stage before changing databases, queues or deployment topology.
