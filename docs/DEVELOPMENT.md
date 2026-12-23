# Development guide

Follow the [quickstart](../README.md#quickstart) for a fresh checkout. Run Make commands from the repository root. Use `make logs` to follow services and `make down` to stop them without deleting named volumes.

## Database selection

Every `make up` starts PostgreSQL 18 with pgvector, Redis, Vite, FastAPI and the four core workers. The separate history profile needs archive settings. Edit `server/.env` and run `make up` again to update the application connection.

- For Supabase keep the remote `DB_HOST`, port, name and credentials.
- For local development use `DB_HOST=pgsql`, `DB_PORT=5432` and match `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` to `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`. Local defaults are all `postgres`. These local initialization values and vector setup apply only on a fresh volume.
- Change `POSTGRES_HOST_PORT` or `REDIS_HOST_PORT` for host port conflicts. Containers still use 5432 and 6379.
- Drain queued events before switching database targets. Both targets use the same Redis volume. Local PostgreSQL does not replicate Supabase data.

## Seed a workspace

After `make migrate`, choose one command from the repository root.

| Command | Result |
| --- | --- |
| `make seed` | Creates the configured workspace and first owner without sample telemetry. The existing `make migrate-seed` alias still works. |
| `make seed-demo` | Runs the same bootstrap, then adds a dashboard snapshot alongside existing services. |

Both commands keep an existing owner and password. For a new owner, enter the workspace name, email, first name, last name and password when prompted. For unattended setup, provide `SEED_WORKSPACE_NAME`, `SEED_USER_EMAIL`, `SEED_USER_FIRST`, `SEED_USER_LAST` and `SEED_USER_PASSWORD` to the seed process. New accounts follow [normal verification](../README.md#quickstart).

Both commands read `server/.env`. Check `DB_HOST`, `DB_DATABASE` and `DASHBOARD_WORKSPACE_SLUG` before seeding. The demo requires `APP_ENV=local` and supports a development Supabase database or local PostgreSQL. **It writes 54,624 synthetic events to the configured database and affects workspace-wide reports.** Use a separate development workspace to isolate these metrics.

Demo services use a `Demo ·` name prefix. Checkout and Inventory include predefined analysis for the Issues page. No AI provider is called. Rerunning the seeder fills missing analysis fields on those two issues when their stable service IDs and fingerprints match. It preserves existing values and skips telemetry generation. A partial snapshot stops the transaction so you can inspect it before changing any data.

The snapshot contains 30 days of sampled HTTP completions across Checkout, Inventory, Search and Identity. Checkout has elevated failures, Search is slow and Inventory has a recorded fix. The seeder inserts events directly into PostgreSQL, runs the incident rules and creates published inbox entries. It skips Redis and external delivery. It does not generate ongoing traffic. Recent windows will become quiet as the sample ages.

## Host development

Use Python 3.12, uv, Node 24 and the pnpm version in [package.json](../client/package.json). From the repository root, install host dependencies.

```sh
(cd server && uv sync --locked --extra archive)
(cd client && pnpm install --frozen-lockfile)
```

For live editing with only the stores in Docker, stop any conflicting application containers. These commands assume the default local ports and credentials.

```sh
docker compose --env-file server/.env -f infra/docker-compose.yml up -d pgsql redis
DB_HOST=127.0.0.1 REDIS_HOST=127.0.0.1 make server-dev
```

Run `make client-dev` in another terminal. Use full Compose for end-to-end ingestion because host API and Vite processes alone leave the workers stopped.

## Database changes

Use a disposable database to generate or test revisions. With the local database running and the default published port, run the following from the repository root.

```sh
DB_HOST=127.0.0.1 DB_PORT=5432 make migration-create msg="describe the change"
```

Autogeneration compares SQLAlchemy metadata with the selected database. Review both directions for unintended drops, trigger changes, indexes and lock duration. The host override above applies to that command only.

**Check the target again** before running `make migrate` or `make migrate-rollback`. Both use a one-off API container with the application configuration. A downgrade can discard data. Follow the [release procedure](DEPLOYMENT-RUNBOOK.md#release-sequence) for a shared database.

## Update generated files

After changing a route or request or response model, run from the repository root.

```sh
make types
git diff -- client/openapi.json client/src/schema.d.ts
(cd client && pnpm build)
```

1. `make export-openapi` imports the app and calls `app.openapi()` through the [export script](../server/scripts/export_openapi.py). It reads the server configuration and needs no running API.
2. `make generate-types` runs openapi-typescript against the exported schema and writes [schema.d.ts](../client/src/schema.d.ts).
3. Review both generated files alongside [HTTP handling](../client/src/lib/http.ts) and [client operations](../client/src/lib/api.ts). Handwritten client types may need separate updates.

Commit changed artifacts with the API change. The legacy `GET /v1/events/trends` alias is intentionally excluded from the schema. Use `GET /api/v1/events/trends` for new callers.

## Verification

Run commands from the repository root after installing host dependencies.

| Change | Check |
| --- | --- |
| Backend logic | `make test-server` and `(cd server && .venv/bin/ruff check)` |
| Frontend logic | `make test-client` and `(cd client && pnpm lint && pnpm build)` |
| Console navigation and workflows | Follow the [Chromium setup](../client/README.md#release-checks), then run `(cd client && pnpm test:browser)` |
| API contract | Follow the [schema export workflow](#update-generated-files) |
| Workers, migrations and restore | Run the [disposable integration suite](DEPLOYMENT-RUNBOOK.md#verify-a-release-locally) |
| Throughput and crash recovery | Pick a [benchmark scenario](TELEMETRY-BENCHMARK.md) |

The browser suite uses mocked API responses. It checks inbox updates, polling during a stream outage and automatic loading of older issue activity. The disposable integration suite checks real Redis signals and PostgreSQL pagination, including the boundary after five changes.

Host tests use the `archive` extra for Parquet and S3 adapters. For Docker tests with `TEST_HISTORY=1`, build the [archive-enabled test image](DEPLOYMENT-RUNBOOK.md#verify-a-release-locally) and pass its tag as `API_IMAGE`. Installing the extra on the host leaves the Docker image unchanged.
