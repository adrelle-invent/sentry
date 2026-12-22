# AD. Sentry

AD. Sentry tracks request success and latency against service-level objectives (SLOs). Applications send HTTP request completions and logs to FastAPI. The console shows which services are consuming their error budgets, when incidents opened and which errors recur.

This is a learning project focused on throughput, failure recovery and application-level observability. The default 30-day objectives are **99.9% request success** and **95% of eligible requests within 500 ms**. Send successful requests as well as failures. With no eligible traffic, the service state is unknown.

## Quickstart

Install Docker with Compose v2.24 or newer and Make. Run these commands at the repository root.

```sh
cp -n server/.env.example server/.env
cp -n client/.env.example client/.env
```

Replace the example `APP_KEY` in `server/.env` with a unique URL-safe secret of at least 32 characters. You can generate one with `openssl rand -hex 32`.

```sh
make up
make ps
```

**Check your database target before migrating.** PostgreSQL with pgvector starts locally even when the application connects to Supabase. The API, workers and migration commands use the application’s `DB_*` settings. Startup leaves the schema alone.

For a new local database, confirm `DB_HOST=pgsql` and wait for the pgsql container to become healthy. Workers may report missing tables until the migration finishes.

```sh
make migrate
make seed
```

For a populated development dashboard, use `make seed-demo` in place of `make seed`. Both set up the owner. The [demo seed](docs/DEVELOPMENT.md#seed-a-workspace) adds four labeled services to the configured workspace, including on Supabase. The sample traffic affects workspace reports.

1. Enter the initial workspace and owner details at the prompts.
2. Open [the console](http://localhost:3000/login) and sign in. Run `make logs` and find your `email_verification` link in the API output. Open it and confirm your email. Keep the log private.
3. For your own telemetry, go to Settings, add a service and create an access key assigned to it. Send a [request completion](docs/TELEMETRY-PIPELINE.md#structured-request-events) to start collecting SLO data.

Check [API readiness](http://localhost:3001/readyz) or browse [interactive API docs](http://localhost:3001/docs). Use `make down` to stop the stack and keep its named volumes.

## Find your way around

| Task | Start here |
| --- | --- |
| Run locally, switch databases or run tests | [Development guide](docs/DEVELOPMENT.md) |
| Understand ingestion and failure recovery | [Architecture](docs/ARCHITECTURE.md) |
| Send telemetry and interpret incidents | [Pipeline guide](docs/TELEMETRY-PIPELINE.md) |
| Measure ingestion and recovery | [Benchmarks](docs/TELEMETRY-BENCHMARK.md) |
| Deploy or troubleshoot a release | [Operations runbook](docs/DEPLOYMENT-RUNBOOK.md) |

See the [documentation index](docs/README.md) for the API, database, diagnostics and deployment guides. Run `make help` for the command list.
