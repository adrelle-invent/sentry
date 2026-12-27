# Release and operations runbook

Use this guide for a manually managed deployment. The repository supplies an application image, a development Compose stack and a static frontend build. You manage the deployment platform, TLS, secret injection, database backups and process supervision.

## Release constraints

| Check before rollout | What to verify |
| --- | --- |
| Account onboarding | Email verification writes signed links to API logs in every environment. SMTP does not change this. Public onboarding requires a separate delivery implementation. Restrict log access. |
| Event durability | HTTP 202 means Redis accepted the event. Losing Redis before persistence can lose accepted data. Decide whether the producer needs a durable replay buffer. |
| Configuration | Set `APP_ENV=production`, `APP_DEBUG=false`, a unique `APP_KEY` with at least 32 URL-safe characters, `FRONTEND_URL`, `ALLOWED_ORIGINS` and `DASHBOARD_WORKSPACE_SLUG`. Keep the signing key consistent across API replicas. |
| PostgreSQL | Check the actual application database, the vector extension and a recent restore drill. The local PostgreSQL container starts even when the API uses Supabase. |
| Redis | Use Redis 8.2 or newer on a private network. Configure a memory ceiling and `noeviction`. The enqueue and readiness scripts require access to `INFO memory`. |
| Mail | Outside local mode, password recovery returns 503 unless `SMTP_HOST` and `SMTP_FROM` are set. Verify STARTTLS and delivery to a controlled account before relying on recovery. |
| Logging | The [logger](../server/core/logger.py) selects JSON using `ENVIRONMENT`, but [settings](../server/core/config.py) exposes `APP_ENV`. Expect console output until these match. Check the emitted format before enabling JSON parsing. |

## Verify a release locally

Run from the repository root with Docker. The integration and benchmark scripts use disposable PostgreSQL and Redis instances. They mount the working tree, so run them from the revision you intend to ship.

```sh
docker build --build-arg WITH_ARCHIVE=true -t sentry-worker-test server
API_IMAGE=sentry-worker-test TEST_HISTORY=1 bash infra/test-workers.sh
API_IMAGE=sentry-worker-test bash infra/k6/run.sh
```

Require a zero exit status from each command. The suite restores a populated database dump and compares migration revision, vector version and selected row counts. It uses simulated mail, model and object storage providers. Run the [recovery scenario](TELEMETRY-BENCHMARK.md) after changes to consumer acknowledgment or retry logic.

## Release sequence

1. Record the previous image, configuration and database revision. Build a release image from a clean checkout with `docker build -t "sentry-api:$(git rev-parse --short HEAD)" server`. Build a separate image with `--build-arg WITH_ARCHIVE=true` if running history.
2. From a release container with the intended runtime configuration, run `alembic current` and `alembic heads`. Review the [pending revisions](../server/alembic/versions) for locks, data changes and compatibility with existing processes. Schedule a maintenance window if needed.
3. For an incompatible migration, stop producer traffic, drain the queue and stop old writers before changing the schema. Confirm the backup is recoverable. Run `alembic upgrade head` once. Check that `alembic current` matches the release head.
4. Start the API and core workers below with matching database and Redis settings. Keep the optional history worker off until its [storage and retention policy](TELEMETRY-PIPELINE.md#history-and-verified-expiry) is approved.
5. Check readiness and all four core heartbeats. Send a [test completion](examples/telemetry.http) to a designated test service. Confirm the event appears once and its counter changes. The sample records a failure, so keep it away from customer SLOs.
6. Serve the compiled frontend with HTTPS and SPA fallback. Verify sign-in, direct links and report data. Resume traffic gradually while watching queue age and failed deliveries.

| Process | Release command |
| --- | --- |
| API | Image default on port 3001 |
| Event persistence | `python -m modules.telemetry.worker` |
| Issue grouping | `python -m modules.telemetry.issue_auditor` |
| SLO evaluation | `python -m modules.telemetry.incident_worker` |
| Delivery | `python -m modules.telemetry.outbox_worker` |
| Optional history | `python -m modules.telemetry.history_worker` |

## Pipeline diagnostics

Set `SENTRY_URL` to the API origin and `SENTRY_ACCESS_TOKEN` to an admin or owner session. The first two checks are public. Keep session tokens private.

```sh
curl -fsS "$SENTRY_URL/healthz"
curl -fsS "$SENTRY_URL/readyz"
curl -fsS -H "Authorization: Bearer $SENTRY_ACCESS_TOKEN" "$SENTRY_URL/api/v1/pipeline"
```

Healthy responses contain `{"status":"healthy"}` and `{"status":"ready"}` respectively. Liveness checks only the application. Readiness checks PostgreSQL, Redis, queue depth and memory pressure. Neither proves workers are processing events.

Read the [pipeline response](../server/modules/telemetry/health.py) twice to see whether lag is growing. Queue state and worker roles are global. Database ages and outbox counts belong to the current workspace.

| Symptom | Investigate | Recovery signal |
| --- | --- | --- |
| Liveness succeeds, readiness returns 503 | Check the configured database and Redis. Compare `global_stream_depth` with `global_stream_capacity`. Inspect Redis memory. | Readiness returns 200 and a test batch is accepted. |
| HTTP 202 but events are missing | Check the [retention rules](TELEMETRY-PIPELINE.md#which-requests-appear-in-events) and Reports first. Inspect `oldest_queued_seconds`, the consumer heartbeat and database write errors. Restore consumer capacity. Preserve queued and pending entries. | Queue age falls and a known event appears once. |
| Errors have no issue | Check `oldest_unaudited_error_seconds` and issue auditor logs. | The age declines or becomes null as grouping completes. |
| Incident appears stale | Check `last_evaluation_seconds_ago`, pending events, service status and [traffic requirements](TELEMETRY-PIPELINE.md#automatic-incidents). A null evaluation age means no completed evaluation. | The cursor advances on subsequent minutes. |
| Inbox changes appear only on the next poll | Check the authenticated `/api/v1/notifications/stream` request for HTTP 200 and `text/event-stream`. Disable proxy buffering for this route, allow idle periods longer than 12 seconds and check Redis Pub/Sub connectivity from the API and outbox worker. | A read in another visible tab triggers an inbox refresh before the next 30-second poll. |
| Notifications are missing | Check `outbox` counts, overdue jobs, preferences and provider logs. The heartbeat covers only the issue alert loop. Confirm provider acceptance before retrying. | Overdue jobs decline and a controlled recipient receives the notification. |

A true `workers` value means at least one instance of the role reported progress within 150 seconds. Idle polls count. A disabled history worker reads false. Compose checks a local marker for each replica. An unhealthy status alone does not trigger a restart.

For local diagnostics, run `make ps` and `make logs`. Correlate an API call using the response header `X-Request-ID`. Use the application-supplied `trace_id` for the monitored request. Remove signed links, tokens and personal data before sharing logs.

## Rollback

If readiness fails persistently, queue age keeps increasing or test events disappear, pause the rollout. Preserve Redis and database state. Record the deployed revision, failing component and last successful request.

- If the migrated schema supports the previous image, restore that image and its matching configuration for the API and workers. Repeat the checks above before resuming traffic.
- If the schema is incompatible, keep writers stopped. Review the specific downgrade with the database owner. Some revisions discard activity history or refuse to drop populated rollups. Rehearse recovery against a separate database before replacing live data.
- After a restore, reconcile queued work and events accepted since the backup. Keep original idempotency keys when replaying. Check for duplicate notifications separately.

## CI and static hosting

[CI](../.github/workflows/ci.yml) runs on pushes and pull requests to main. Backend and worker deployment remains manual. [GitHub Pages](../.github/workflows/vite-deploy.yml) publishes the frontend from the vite-deploy branch or manual dispatch.

Set the Pages repository variable `VITE_API_BASE_URL` to the HTTPS API URL including `/api/v1`. Allow the Pages origin in the API and include the repository subpath in `FRONTEND_URL`. The Pages fallback serves the SPA with HTTP 404 on direct links. For same-origin hosting, route API requests before the SPA fallback. See the [frontend release checks](../client/README.md#release-checks).

### Firebase Hosting

Run [the deployment script](../scripts/deploy-firebase.sh) from the repository root with Node.js 22.12+, pnpm and npx installed.

```bash
./scripts/deploy-firebase.sh
```

Before the first release, set `VITE_API_BASE_URL=https://your-api-host/api/v1` in the ignored `client/.env.production.local`, replacing the host with your deployed API. An exported environment variable takes precedence. Allow `https://adrelle-sentry.web.app` in the API's CORS settings. Firebase serves only the frontend, so the script rejects the default relative API path.

The script uses `~/.config/publish/firebase-admin.json` unless you set `GOOGLE_APPLICATION_CREDENTIALS` to another absolute path. Keep credentials outside the repository. Use `./scripts/deploy-firebase.sh --dry-run` to validate the API setting and build without credentials or an upload.

The script installs locked dependencies, builds the local workspace (including uncommitted changes) and uploads `client/dist` to site `adrelle-sentry` in project `porfolio-website-fa94b`. The GitHub Pages workflow does not publish to Firebase.

After release, open [the homepage](https://adrelle-sentry.web.app) and reload [a direct settings link](https://adrelle-sentry.web.app/settings). Both should serve the app with HTTP 200. Sign in and check the browser network panel to confirm requests reach the configured API. If the release fails these checks, restore the previous version from the site's Hosting release history in the Firebase console.
