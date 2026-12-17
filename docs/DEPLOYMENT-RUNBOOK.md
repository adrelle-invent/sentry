# Deployment runbook

## What runs automatically

Pushes and pull requests targeting main run the GitHub Actions CI workflow. It checks the frontend with ESLint, Vitest, a production build and Playwright Chromium. It runs Ruff, pytest with archive dependencies, Compose validation and isolated integration tests. There is no automatic deployment of the API, workers or database.

The separate GitHub Pages workflow runs on the vite-deploy branch or manual dispatch. Set the repository variable `VITE_API_BASE_URL` to the public HTTPS API base including `/api/v1`. Configure the API to allow the Pages origin, and set `FRONTEND_URL` to the full client base for authentication links. The workflow builds a repository subpath and copies the SPA to 404.html for direct links. Pages still returns HTTP 404 for those fallback requests. For a custom domain at the root adjust the build base.

## Verify a release locally

Use the [development guide](DEVELOPMENT.md) for Compose. The local stack uses Vite, source mounts, example database credentials and Uvicorn reload. Keep it local.

```bash
docker build --build-arg WITH_ARCHIVE=true -t sentry-worker-test server
API_IMAGE=sentry-worker-test TEST_HISTORY=1 bash infra/test-workers.sh
API_IMAGE=sentry-worker-test BENCH_MODE=baseline BATCHES=10 BATCHES_PER_SECOND=2 bash infra/k6/run.sh
```

Both scripts create disposable databases and Redis instances. The integration script dumps a populated PostgreSQL database and restores it into a second database, checking the revision, pgvector and selected row counts. This exercises restore tooling. Arrange backup schedules, retention and restore drills separately for your hosted database.

## Manual deployment checklist

1. Build the API image with `docker build -t sentry-api server`. The default command runs Uvicorn on 3001. Start each core worker using the module commands in [Compose](../infra/docker-compose.yml). Build with WITH_ARCHIVE=true for the optional history worker.
2. Provide runtime secrets and database configuration externally. Use a unique APP_KEY, disable debug, configure allowed origins and restrict database and Redis network access. Keep Redis on a trusted private network with noeviction and an explicit memory ceiling. Ensure the database has the vector extension.
3. Verify the database target and a restorable backup before running `alembic upgrade head` once from the release image. Check compatibility with the old release before rolling out processes.
4. Check /readyz, worker progress and event processing before switching traffic. Monitor [pipeline diagnostics](TELEMETRY-PIPELINE.md#pipeline-operations). Redis loss can discard accepted events that have yet to reach PostgreSQL.
5. For a same-origin frontend, serve the compiled client/dist with SPA fallback and route /api/v1 to the API. Configure TLS at your ingress. Verify sign-in, verification and reset links on the deployed origin. Authentication email currently uses log delivery, so restrict log access.
6. On failure, restore the previous compatible image and check queue drain. Review migration reversibility before considering a database downgrade.
