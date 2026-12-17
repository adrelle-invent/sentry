SHELL := /bin/bash
COMPOSE := docker compose -f infra/docker-compose.yml --env-file ./server/.env

.PHONY: migrate-seed migrate-rollback help up down logs ps migrate migration-create server-dev client-dev test-server test-client export-openapi generate-types types

help:
	@echo "AD. Sentry Makefile Commands:"
	@echo "-----------------------------------"
	@echo "  make up              - Start the development stack"
	@echo "  make down            - Stop infrastructure services"
	@echo "  make logs            - Tail infrastructure container logs"
	@echo "  make ps              - Show service health"
	@echo "  make migrate-rollback - Revert the last migration on the configured database"
	@echo "  make migrate         - Run pending database migrations (Alembic)"
	@echo "  make migrate-seed    - Create the initial workspace and owner"
	@echo "  make migration-create msg='description' - Generate a new Alembic migration"
	@echo "  make server-dev      - Run FastAPI backend development server"
	@echo "  make client-dev      - Run Vite React frontend development server"
	@echo "  make test-server     - Run backend pytest suite"
	@echo "  make test-client     - Run frontend test suite"
	@echo "  make export-openapi  - Export OpenAPI spec to client/openapi.json"
	@echo "  make generate-types  - Generate TypeScript definitions from client/openapi.json"
	@echo "  make types           - Export OpenAPI spec and generate TypeScript definitions"

up:
	$(COMPOSE) up -d --build

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f

ps:
	$(COMPOSE) ps

migrate:
	$(COMPOSE) run --rm --no-deps api alembic upgrade head

migration-create:
	cd server && .venv/bin/alembic revision --autogenerate -m "$(msg)"

migrate-rollback:
	$(COMPOSE) run --rm --no-deps api alembic downgrade -1

migrate-seed:
	$(COMPOSE) run --rm --no-deps api python -m scripts.seed

server-dev:
	cd server && .venv/bin/fastapi dev --port 3001

client-dev:
	cd client && pnpm dev

test-server:
	cd server && .venv/bin/pytest

test-client:
	cd client && pnpm test --run

export-openapi:
	cd server && uv run python scripts/export_openapi.py

generate-types:
	cd client && pnpm generate-types

types: export-openapi generate-types
