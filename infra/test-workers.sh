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
run_api() {
    docker run --rm --network "container:$db" -v "$PWD/server:/code:ro" -w /code \
    -v /dev/null:/code/.env:ro \
    -e ISOLATED_PIPELINE_TEST=1 -e PYTHONDONTWRITEBYTECODE=1 \
    -e DB_HOST=127.0.0.1 -e DB_PORT=5432 -e DB_USERNAME=postgres \
    -e DB_PASSWORD=test -e DB_DATABASE=postgres -e REDIS_HOST=127.0.0.1 -e REDIS_PORT=6379 \
    -e APP_KEY=local_test_only_1234567890abcdef1234567890 \
    "$image" "$@"
}
sql(){ docker exec "$db" psql -XAtq -v ON_ERROR_STOP=1 -U postgres -c "$1"; }
if [[ ${TEST_HISTORY:-0} == 1 ]]; then
    if ! run_api env PYTHONPATH="${HISTORY_PYTHONPATH:-}" python -c 'import boto3, pyarrow'; then
        echo "History dependencies unavailable in $image. Build with --build-arg WITH_ARCHIVE=true and set API_IMAGE to that image." >&2
        exit 1
    fi
fi
# Exercise the legacy JSON migration in both directions before seeding the pipeline.
run_api alembic upgrade a6c1a23ae04b
sql "INSERT INTO workspaces (slug,name) VALUES ('legacy','Legacy'),('other','Other');
     INSERT INTO services (workspace_id,slug,name,environment,status)
     SELECT w.id, label, label, 'production','active'
     FROM workspaces w CROSS JOIN unnest(ARRAY['allowed','denied','foreign']) label
     WHERE (w.slug='other') = (label='foreign');
     INSERT INTO access_keys (workspace_id,name,key_prefix,key_hash,is_active,allowed_services)
     SELECT id,'legacy','fixture','fixture',true,
       (SELECT json_object_agg(id::text,slug<>'denied') FROM services)
     FROM workspaces WHERE slug='legacy'"
run_api alembic upgrade 89436ecd1439
[[ $(sql 'SELECT slug FROM services JOIN access_key_services a ON a.service_id=services.id') == allowed ]]
run_api alembic downgrade a6c1a23ae04b
[[ $(sql "SELECT allowed_services::jsonb=jsonb_build_object(s.id::text,true)
          FROM access_keys k JOIN services s ON s.workspace_id=k.workspace_id WHERE s.slug='allowed'") == t ]]
sql "DELETE FROM workspaces WHERE slug IN ('legacy','other')"
echo 'PASS: legacy service permissions preserved in both directions'
run_api sh -ec 'alembic upgrade head
        alembic downgrade 8d9feca97ac7
        alembic upgrade head
        python -m scripts.validate_pipeline'
run_api python -m scripts.validate_request_metrics

# A rollback must merge all counters even when different writers shared a minute.
snapshot(){
    sql "SELECT workspace_id, service_id, bucket, key, sum(value::bigint)
         FROM service_metrics m CROSS JOIN LATERAL jsonb_each_text(
            to_jsonb(m) - ARRAY['workspace_id','service_id','bucket','metric_slot'])
         GROUP BY 1,2,3,4 ORDER BY 1,2,3,4"
}
sql "INSERT INTO events (workspace_id,service_id,idempotency_key,occurred_at,
                         event_type,level,message,attributes,metric_slot)
     SELECT workspace_id,service_id,'split-'||slot,occurred_at,
            event_type,level,message,attributes,slot
     FROM events CROSS JOIN generate_series(0,7) AS slot
     WHERE idempotency_key='test-0'"
[[ $(sql 'SELECT count(DISTINCT metric_slot) FROM service_metrics') == 8 ]]
before=$(snapshot)
sql "BEGIN; DELETE FROM events WHERE idempotency_key='split-7'; ROLLBACK"
[[ $(snapshot) == "$before" ]]
run_api alembic downgrade f812db7a51ee
[[ $(snapshot) == "$before" ]]
run_api alembic upgrade head
[[ $(snapshot) == "$before" ]]
[[ $(sql 'SELECT count(*) FROM events WHERE metric_slot<>0') == 0 ]]
sql "DELETE FROM events WHERE idempotency_key LIKE 'split-%'"
[[ $(sql 'SELECT sum(events) FROM service_metrics') == 1006 ]]
echo 'PASS: populated rollback, upgrade, and legacy deletion'
run_api python -m scripts.validate_lifecycle
run_api python -m scripts.validate_incidents
run_api python -m scripts.validate_notifications
if [[ ${TEST_HISTORY:-0} == 1 ]]; then
    run_api env PYTHONPATH="${HISTORY_PYTHONPATH:-}" python -m scripts.validate_history
fi
run_api python -m scripts.validate_insights
run_api python -m scripts.validate_auth

# Verify a populated database can be restored into a separate empty database.
docker exec "$db" createdb -U postgres restore_check
docker exec "$db" pg_dump -U postgres -Fc postgres |
    docker exec -i "$db" pg_restore --exit-on-error -U postgres -d restore_check
check_restore() {
    docker exec "$db" psql -U postgres -d "$1" -XAtq -v ON_ERROR_STOP=1 -c \
        "SELECT version_num, (SELECT count(*) FROM events),
                (SELECT count(*) FROM issues), (SELECT count(*) FROM users),
                (SELECT extversion FROM pg_extension WHERE extname='vector')
         FROM alembic_version"
}
original=$(check_restore postgres)
restored=$(check_restore restore_check)
[[ -n "$original" && "$original" == "$restored" ]]
echo 'PASS: PostgreSQL dump restored with matching migration, row counts and pgvector'
