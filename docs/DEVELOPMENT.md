# Development guide

Follow the [quickstart](../README.md#-quickstart-guide) for a fresh checkout. Run Make commands from the repository root. Use `make logs` to follow services and `make down` to stop them without deleting named volumes.

## Database selection

Every `make up` starts PostgreSQL 18 with pgvector, Redis, Vite, FastAPI and the four core workers. The separate history profile needs archive settings. Edit `server/.env` and run `make up` again to update the application connection.

- For Supabase keep the remote `DB_HOST`, port, name and credentials.
- For local development use `DB_HOST=pgsql`, `DB_PORT=5432` and match `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` to `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`. Local defaults are all `postgres`. These local initialization values and vector setup apply only on a fresh volume.
- Change `POSTGRES_HOST_PORT` or `REDIS_HOST_PORT` for host port conflicts. Containers still use 5432 and 6379.
- Drain queued events before switching database targets. Both targets use the same Redis volume. Local PostgreSQL does not replicate Supabase data.

## Host development

For host processes use Python 3.12 with `uv sync --locked` in server and Node 24 with `pnpm install --frozen-lockfile` in client. Start just the stores with `docker compose --env-file server/.env -f infra/docker-compose.yml up -d pgsql redis`. Use host overrides for Docker DNS names, for example `DB_HOST=127.0.0.1 REDIS_HOST=127.0.0.1 make server-dev` with default local ports. Run `make client-dev` separately.

Run `make test-server`, `make test-client` and `make types` from the root. See the [deployment runbook](DEPLOYMENT-RUNBOOK.md) for integration tests.
