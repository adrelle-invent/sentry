# 👁️ AD. Sentry — Infrastructure & System Observability

AD. Sentry ingests structured logs in batches, groups errors into issues and tracks request success, latency and error trends by service.

- [Project scope, reliability architecture and implementation roadmap](docs/RELIABILITY-ROADMAP.md)
- [Send events and interpret service objectives](docs/TELEMETRY-PIPELINE.md)
- [Reproduce the local k6 load tests](docs/TELEMETRY-BENCHMARK.md)

---

## 📁 Repository Structure

```text
repo/
├── .agents/                        # AI agent configurations and context
├── docs/                           # System architecture, runbooks, and API specs
├── client/                         # React + Vite frontend application
│   ├── src/
│   │   ├── api/                    # API client and generated TypeScript types
│   │   ├── components/             # Global shared UI atoms
│   │   ├── modules/                # Domain-specific frontend slices (e.g., auth/)
│   │   └── router.tsx              # Application routing
│   └── package.json
├── server/                         # FastAPI backend service
│   ├── alembic/                    # Database migrations
│   ├── core/                       # Global configuration, database, and security
│   ├── modules/                    # Vertical domain slices (router, services, models, schemas)
│   └── pyproject.toml
├── infra/                          # Docker Compose and local reverse proxy (Nginx)
├── Makefile                        # Unified command runner
└── README.md

```

---

## 🚀 Quickstart Guide

The root `Makefile` orchestrates your local development workflow across Docker Compose, migrations, dependencies, and servers.

Install Docker with Compose v2 and Make. On a fresh checkout run

```bash
cp -n server/.env.example server/.env
cp -n client/.env.example client/.env
# Set APP_KEY to a unique URL-safe secret of at least 32 characters.
make up
make ps
```

Open http://localhost:3000. For a new local database, wait for pgsql to become healthy, confirm `DB_HOST=pgsql`, then run `make migrate` and `make migrate-seed` to create the schema and owner. Workers can log missing tables until migrations finish.

PostgreSQL runs even when you use Supabase. Keep your existing `DB_*` settings for Supabase. Startup never migrates or seeds either database. **Migration and seed commands target the configured application database.** See the [development guide](docs/DEVELOPMENT.md) before switching targets.

---

## 📚 Documentation Directory

Comprehensive technical blueprints and operational runbooks are maintained in the `docs/` folder:

- [Architecture Overview](docs/ARCHITECTURE.md) — System topology, domain-driven structure, and execution lifecycles.
- [Development Guide](docs/DEVELOPMENT.md) — Local environment setup, toolchain requirements, and debugging guidelines.
- [API Contract & Types](docs/API-CONTRACT.md) — OpenAPI generation and frontend-to-backend type synchronization workflow.
- [Database Schema](docs/DATABASE-SCHEMA.md) — Asynchronous SQLAlchemy models, Alembic standards, and indexing strategies.
- [Reliability & Logging](docs/RELIABILITY-AND-LOGGING.md) — Structlog configuration, correlation ID tracing, and global error handling.
- [Deployment Runbook](docs/DEPLOYMENT-RUNBOOK.md) — Multi-stage container builds, CI/CD pipelines, and zero-downtime release steps.

<!--
Designed and implemented a high-throughput telemetry platform that processed 2 million structured events in load testing, sustaining approximately 4,800 events per second with asynchronous error grouping, service-level objective calculations, and operational reporting.
 -->