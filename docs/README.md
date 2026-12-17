# Documentation

Start with the [quickstart](../README.md#quickstart) to run the console and create a workspace.

## Build and integrate

| Guide | What it covers |
| --- | --- |
| [Development](DEVELOPMENT.md) | Compose, Supabase, local tools and test commands |
| [Frontend](../client/README.md) | Account flows, browser tests and static hosting |
| [API contract](API-CONTRACT.md) | Credentials, OpenAPI and generated TypeScript |
| [HTTP examples](examples/telemetry.http) | Readiness, a request completion, event search and worker status |
| [Database](DATABASE-SCHEMA.md) | Table ownership, counters, migrations and restore checks |

## Understand and operate

| Guide | What it covers |
| --- | --- |
| [Architecture](ARCHITECTURE.md) | Request flow, worker responsibilities and failure boundaries |
| [Telemetry pipeline](TELEMETRY-PIPELINE.md) | Payloads, targets, burn rates, issues, notifications and history |
| [Reliability and logging](RELIABILITY-AND-LOGGING.md) | Health signals and troubleshooting |
| [Benchmarks](TELEMETRY-BENCHMARK.md) | Baseline, capacity, crash recovery and counter contention |
| [Deployment](DEPLOYMENT-RUNBOOK.md) | CI, Pages, manual deployment and rollback |
| [Roadmap](RELIABILITY-ROADMAP.md) | Learning objectives, completed phases and future experiments |

[Archived design notes](archive/README.md) preserve earlier proposals. Use the guides above for current behavior.
