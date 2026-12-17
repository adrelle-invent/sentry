# API contract

The local API listens on `http://localhost:3001`. Use [Swagger UI](http://localhost:3001/docs) for interactive requests or inspect the [checked-in OpenAPI schema](../client/openapi.json). The [route registration](../server/main.py) connects handlers to their authentication dependencies.

## Choose the right credential

| Request | Access |
| --- | --- |
| `GET /healthz`, `GET /readyz` | Public probes |
| `POST /api/v1/events`, `POST /api/v1/events/batch` | Producer key in `X-API-Key` assigned to every submitted service |
| `GET /api/v1/events`, `GET /api/v1/issues`, `GET /api/v1/incidents` | Verified user with `Authorization: Bearer <access_token>` |
| `GET /api/v1/pipeline` | Admin or owner session |

Sign in with `POST /api/v1/auth/login`. The application creates producer keys in Settings. Keep both credentials out of frontend builds, commits and shared logs.

The [REST Client examples](examples/telemetry.http) use process environment variables for the workspace ID, service ID, ingestion key and optional session token. Use a local test service because sending the example records a real failure. For curl, payload fields and retry behavior, see the [producer guide](TELEMETRY-PIPELINE.md#producer-and-administrator-access) and [delivery contract](TELEMETRY-PIPELINE.md#delivery-contract).

## Update generated files

After changing a route or request or response model, install the [development dependencies](DEVELOPMENT.md#host-development) and run from the repository root.

```sh
make types
git diff -- client/openapi.json client/src/schema.d.ts
(cd client && pnpm build)
```

1. `make export-openapi` imports the app and calls `app.openapi()` through the [export script](../server/scripts/export_openapi.py). It reads the server configuration and needs no running API.
2. `make generate-types` runs openapi-typescript against the exported schema and writes [schema.d.ts](../client/src/schema.d.ts).
3. Review both generated files alongside [HTTP handling](../client/src/lib/http.ts) and [client operations](../client/src/lib/api.ts). Handwritten client types may need separate updates.

Commit changed artifacts with the API change. The legacy `GET /v1/events/trends` alias is intentionally excluded from the schema. Use `GET /api/v1/events/trends` for new callers.
