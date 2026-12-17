# Pipeline diagnostics

Start with `make ps` and `make logs`. Check API liveness, dependency readiness and worker progress separately.

| Signal | Interpretation |
| --- | --- |
| [GET /healthz](http://localhost:3001/healthz) | The API can answer a request. This probe skips database and queue checks. |
| [GET /readyz](http://localhost:3001/readyz) | PostgreSQL responds and Redis reports room under the stream and memory thresholds. A later batch can still exceed available space. |
| `GET /api/v1/pipeline` | An admin session can inspect worker activity, queue depth and age, outstanding errors, evaluation age and outbox jobs. |
| Compose worker health | Each container checks the age of its own progress marker. Docker marks a stale container unhealthy. Automatic restart requires process exit. |

The queue and worker roles are shared. The database lag and job counts relate to the dashboard workspace. A role can report active while one replica has stalled. See [probe implementation](../server/modules/telemetry/health.py) and [worker heartbeat behavior](TELEMETRY-PIPELINE.md#pipeline-operations).

## Investigate a symptom

| Symptom | First checks |
| --- | --- |
| API responds but readiness returns 503 | Check database connectivity from the API container, Redis availability and queue pressure. A healthy local PostgreSQL container says nothing about a remote Supabase target. |
| Events return 202 but reports lag | Compare queue age and consumer progress. Check PostgreSQL write failures. Preserve Redis data while events are pending. |
| Events appear but errors remain ungrouped | Inspect the oldest unaudited error and the issue auditor logs. |
| Incident state looks stale | Check the evaluation cursor, queued work, service status and minimum eligible traffic in the [incident rules](TELEMETRY-PIPELINE.md#automatic-incidents). |
| No notifications arrive | Check user preferences, outbox status and provider configuration. The outbox heartbeat covers the issue alert loop only. |
| History worker is inactive | This is expected until the [history profile](TELEMETRY-PIPELINE.md#enable-the-worker) is configured and started. |

## Correlate logs

The [HTTP middleware](../server/core/middleware.py) accepts an incoming `X-Request-ID` or generates one. It binds that ID to the request log context and adds it to normal responses with `X-Process-Time` in seconds. An event’s `trace_id` comes from the monitored application and can span multiple events.

The [logger](../server/core/logger.py) writes to stdout. Its renderer checks `ENVIRONMENT` while the settings model defines `APP_ENV`. Setting `APP_ENV=production` alone currently leaves the console renderer active. Verify emitted output before configuring a JSON log collector.

Treat logs as sensitive. Verification previews contain signed links in every environment. Local password resets also appear in logs. Redact links, keys and session tokens before sharing diagnostics.
