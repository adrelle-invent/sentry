# AD. Sentry documentation

[Start the local stack](../README.md#quickstart) · [HTTP examples](examples/telemetry.http) · [OpenAPI schema](../client/openapi.json)

| I want to… | Guide |
| --- | --- |
| Choose a database, run tests or change the schema | [Development](DEVELOPMENT.md) |
| Understand worker responsibilities, data ownership and failure boundaries | [Architecture](ARCHITECTURE.md) |
| Send requests, set objectives and investigate incidents | [Telemetry](TELEMETRY-PIPELINE.md) |
| Trace live notifications and console refresh intervals | [Console updates](ARCHITECTURE.md#console-updates) |
| Compare throughput, consumer recovery or PostgreSQL contention | [Benchmarks](TELEMETRY-BENCHMARK.md) |
| Deploy, diagnose a backlog or roll back | [Operations](DEPLOYMENT-RUNBOOK.md) |
| Publish the frontend to Firebase | [Firebase Hosting](DEPLOYMENT-RUNBOOK.md#firebase-hosting) |
| Run the console or test browser workflows | [Frontend](../client/README.md) |

For a production evaluation, start with the [release constraints](DEPLOYMENT-RUNBOOK.md#release-constraints). For an incident in progress, go directly to [pipeline diagnostics](DEPLOYMENT-RUNBOOK.md#pipeline-diagnostics).
