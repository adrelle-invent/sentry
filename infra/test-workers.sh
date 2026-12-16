#!/usr/bin/env bash
# Run against disposable services sharing a loopback-only network namespace.
set -euo pipefail
cd "$(dirname "$0")/.."
image=${API_IMAGE:-infra-api}
docker image inspect "$image" >/dev/null
db=$(docker run --rm -d --network none -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector:pg18-trixie)
cleanup() {
    if [[ -n "${cache:-}" ]]; then docker stop -t 2 "$cache" >/dev/null; fi
    docker stop -t 2 "$db" >/dev/null
}
trap cleanup EXIT
cache=$(docker run --rm -d --network "container:$db" redis:8.6.0-alpine3.23)
for i in {1..40}; do
    if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
    sleep 1
done
docker exec "$db" psql -U postgres -c 'CREATE EXTENSION vector'
docker run --rm --network "container:$db" -v "$PWD/server:/code:ro" -w /code \
    -e ISOLATED_PIPELINE_TEST=1 -e PYTHONDONTWRITEBYTECODE=1 \
    -e DB_HOST=127.0.0.1 -e DB_PORT=5432 -e DB_USERNAME=postgres \
    -e DB_PASSWORD=test -e DB_DATABASE=postgres -e REDIS_HOST=127.0.0.1 -e REDIS_PORT=6379 \
    -e APP_KEY=local_test_only_1234567890abcdef1234567890 \
    "$image" sh -ec 'alembic upgrade head
        alembic downgrade 8d9feca97ac7
        alembic upgrade head
        python -m scripts.validate_pipeline'
