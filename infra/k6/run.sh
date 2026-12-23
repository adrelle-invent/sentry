#!/usr/bin/env bash
# All containers share a loopback-only namespace. The target is intentionally fixed.
set -euo pipefail
cd "$(dirname "$0")/../.."
image=${API_IMAGE:-infra-api}
k6_image=grafana/k6@sha256:3d8e5c7f1d53ec59408c2ffbd9943602a0985ffcbd4a2430ec00f3ffca89796e
mode=${BENCH_MODE:-baseline}
# Retain the old single-scenario shortcuts, but never mix two workloads.
if [[ ${RECOVERY:-0} == 1 && ${ROLLUP_TEST:-0} == 1 ]]; then
    echo "Choose one benchmark scenario" >&2
    exit 2
fi
if [[ ${RECOVERY:-0} == 1 ]]; then mode=recovery; fi
if [[ ${ROLLUP_TEST:-0} == 1 ]]; then mode=rollup; fi
app_limits=()
db_limits=()
workers=1
consumers=${CONSUMERS:-1}
profile=${PROFILE:-0}
case "$mode" in
    baseline)
        app_limits=(--cpus=0.25 --memory=256m)
        db_limits=(--cpus=0.50 --memory=512m)
        batches=${BATCHES:-20}
        rate=${BATCHES_PER_SECOND:-2}
        vus=${VUS:-2}
        ;;
    capacity)
        workers=2
        consumers=${CONSUMERS:-4}
        batches=${BATCHES:-300}
        rate=${BATCHES_PER_SECOND:-10}
        vus=${VUS:-4}
        ;;
    recovery)
        consumers=1
        batches=${BATCHES:-50}
        rate=${BATCHES_PER_SECOND:-10}
        vus=${VUS:-4}
        ;;
    rollup) profile=1 ;;
    *) echo 'Choose BENCH_MODE=baseline, capacity, recovery or rollup' >&2; exit 2 ;;
esac
if [[ $mode != rollup ]]; then
    retries=${RETRIES:-0}
    for n in "$batches" "$rate" "$vus" "$consumers"; do
        [[ "$n" =~ ^[1-9][0-9]*$ ]] || { echo 'Expected positive workload sizes' >&2; exit 2; }
    done
    [[ "$retries" =~ ^[0-9]+$ ]] || exit 2
    (( vus <= batches )) || { echo 'VUS must not exceed BATCHES' >&2; exit 2; }
fi
[[ "$profile" == 0 || "$profile" == 1 ]] || exit 2
postgres_args=()
if [[ ${TUNED:-0} == 1 || -n ${MAX_WAL_MB:-} ]]; then
    echo 'Legacy WAL overrides retired. Use the standard PostgreSQL configuration for comparable runs.' >&2
    exit 2
fi
if (( profile )); then
    postgres_args+=(-c shared_preload_libraries=pg_stat_statements -c track_io_timing=on
                    -c pg_stat_statements.track=all)
fi
docker image inspect "$image" >/dev/null
db=$(docker run --rm -d --network none "${db_limits[@]}" --shm-size=256m -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector:pg18-trixie "${postgres_args[@]}")
siblings=()
cleanup(){
    if (( ${#siblings[@]} )); then docker stop -t 4 "${siblings[@]}" >/dev/null || true; fi
    docker stop -t 3 "$db" >/dev/null
}
trap cleanup EXIT
net=(--network "container:$db")
cache=$(docker run --rm -d "${net[@]}" "${app_limits[@]}" redis:8.6.0-alpine3.23 redis-server --maxmemory 160mb --maxmemory-policy noeviction)
siblings+=("$cache")
for i in {1..120}; do
    if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
    sleep 1
done
sql(){ docker exec "$db" psql -XAtq -v ON_ERROR_STOP=1 -U postgres -c "$1"; }
sql 'CREATE EXTENSION vector'
app=("${net[@]}" "${app_limits[@]}" -v "$PWD/server:/code:ro" -w /code -e PYTHONDONTWRITEBYTECODE=1
     -e DB_HOST=127.0.0.1 -e DB_PORT=5432 -e DB_USERNAME=postgres -e DB_PASSWORD=test -e DB_DATABASE=postgres
     -e REDIS_HOST=127.0.0.1 -e REDIS_PORT=6379 -e DASHBOARD_WORKSPACE_SLUG=ad-sentry -e APP_DEBUG=false
     -v /dev/null:/code/.env:ro -e APP_KEY=local_test_only_1234567890abcdef1234567890 "$image")
docker run --rm "${app[@]}" alembic upgrade head
sql "INSERT INTO workspaces(id,slug,name) VALUES ('00000000-0000-4000-8000-000000000001','ad-sentry','k6');
     INSERT INTO services(id,workspace_id,slug,name,environment,status)
     SELECT ('10000000-0000-4000-8000-00000000000'||i)::uuid,'00000000-0000-4000-8000-000000000001','api-'||i,'API '||i,'production','active' FROM generate_series(1,4) AS i;"
if (( profile )); then sql 'CREATE EXTENSION pg_stat_statements'; fi
if [[ $mode == rollup ]]; then
    source infra/k6/rollup-test.sh
    exit 0
fi
# Mint one key for this disposable database. Only its digest is stored.
export INGEST_KEY
INGEST_KEY=$(sql "SELECT 'sk_' || replace(gen_random_uuid()::text, '-', '')")
sql "INSERT INTO access_keys(workspace_id,name,key_prefix,key_hash,is_active)
     SELECT id,'k6',left('$INGEST_KEY',8),encode(sha256(convert_to('$INGEST_KEY','UTF8')),'hex'),true
     FROM workspaces WHERE slug='ad-sentry';
     INSERT INTO access_key_services(access_key_id,service_id)
     SELECT k.id,s.id FROM access_keys k JOIN services s ON s.workspace_id=k.workspace_id;"
api=$(docker run --rm -d "${app[@]}" uvicorn main:app --host 127.0.0.1 --port 3001 --workers "$workers" --no-access-log)
siblings+=("$api")
echo "mode=$mode api_workers=$workers consumers=$consumers"
start_consumer(){ docker run --rm -d "${app[@]}" python -m modules.telemetry.worker; }
for ((i=0;i<consumers;i++)); do
    consumer_index=${#siblings[@]}
    consumer=$(start_consumer)
    siblings+=("$consumer")
done
for worker in issue_auditor outbox_worker incident_worker; do
    siblings+=("$(docker run --rm -d "${app[@]}" python -m "modules.telemetry.$worker")")
done
for i in {1..120}; do
    if docker exec "$api" curl -fsS http://127.0.0.1:3001/readyz >/dev/null 2>&1; then break; fi
    sleep 1
done
docker exec "$api" curl -fsS http://127.0.0.1:3001/readyz
# Do not measure startup or inject a crash before the consumer is polling.
for i in {1..120}; do
    alive=$(docker exec "$cache" redis-cli EXISTS worker:alive:events_consumer worker:alive:issue_auditor worker:alive:incident_worker worker:alive:outbox_worker)
    if [[ $alive == 4 ]]; then break; fi
    sleep 1
done
[[ $alive == 4 ]] || { echo 'Core workers did not start' >&2; exit 1; }
echo " batches=$batches rate=$rate vus=$vus consumers=$consumers retries=$retries postgres=${postgres_args[*]}"
docker run --rm "${net[@]}" "$k6_image" version
pending_count(){
    docker exec "$cache" redis-cli --raw XPENDING events telemetry-events | sed -n '1p'
}
if (( profile )); then
    sql 'SELECT pg_stat_statements_reset()'
fi
# Block persistence so the sole consumer cannot acknowledge before the crash.
if [[ $mode == recovery ]]; then
    # Keep access-key reads available. The lock expires even on a failed test.
    sql 'BEGIN; LOCK events IN SHARE MODE; SELECT pg_sleep(15); COMMIT' >/dev/null &
    lock_pid=$!
    for i in {1..50}; do
        locked=$(sql "SELECT count(*) FROM pg_locks WHERE relation='events'::regclass AND mode='ShareLock' AND granted")
        if [[ "$locked" == 1 ]]; then break; fi
        sleep 0.1
    done
    [[ "$locked" == 1 ]] || exit 1
fi
start=$(date +%s%3N)
rc=0
docker run --rm "${net[@]}" -v "$PWD/infra/k6:/load:ro" -e INGEST_KEY -e RETRIES="$retries" -e BATCHES="$batches" -e BATCHES_PER_SECOND="$rate" -e VUS="$vus" "$k6_image" run --quiet --no-usage-report /load/ingest.js &
pid=$!
if [[ $mode == recovery ]]; then
    for i in {1..60}; do
        pending=$(pending_count)
        if [[ "$pending" =~ ^[1-9][0-9]*$ ]]; then break; fi
        sleep 0.25
    done
    if [[ ! "$pending" =~ ^[1-9][0-9]*$ ]]; then
        echo "No pending entries observed before crash" >&2
        exit 1
    fi
    echo "crash_pending=$pending"
    docker kill "$consumer" >/dev/null
    wait "$lock_pid"
    siblings[consumer_index]=$(start_consumer)
fi
while kill -0 "$pid" 2>/dev/null; do
    echo "elapsed=$((($(date +%s%3N)-start)/1000))s stream=$(docker exec "$cache" redis-cli XLEN events) counted=$(sql 'SELECT coalesce(sum(events),0) FROM service_metrics')"
    if (( profile )); then
        sql "SELECT 'active=' || coalesce(json_object_agg(reason, n)::text, '{}')
             FROM (SELECT coalesce(wait_event, 'running') reason, count(*) n
                   FROM pg_stat_activity WHERE backend_type='client backend'
                   AND state='active' AND pid<>pg_backend_pid() GROUP BY 1) samples"
    fi
    sleep 5
done
wait "$pid" || rc=$?
for i in {1..180}; do
    left=$(docker exec "$cache" redis-cli XLEN events)
    if [[ "$left" == 0 && "$(sql "SELECT count(*) FROM events WHERE issue_id IS NULL AND level IN ('error','fatal')")" == 0 ]]; then break; fi
    sleep 1
done
[[ "$(sql "SELECT count(*) FROM events WHERE issue_id IS NULL AND level IN ('error','fatal')")" == 0 ]] || rc=1
echo "elapsed_to_check_ms=$(($(date +%s%3N)-start)) stream=$left"
if (( profile )); then
    sql "SELECT json_build_object('raw_insert_ms',round(sum(total_exec_time) FILTER (WHERE query LIKE 'INSERT INTO events %')::numeric,1),
             'metrics_only_ms',round(sum(total_exec_time) FILTER (WHERE toplevel AND query LIKE '%INSERT INTO service_metrics%')::numeric,1),
             'rollup_ms',round(sum(total_exec_time) FILTER (WHERE NOT toplevel)::numeric,1),
             'rollup_calls',sum(calls) FILTER (WHERE NOT toplevel))
         FROM pg_stat_statements
         WHERE (toplevel AND query LIKE 'INSERT INTO events %')
            OR query LIKE '%INSERT INTO service_metrics%'"
    sql "SELECT json_build_object('top_level',toplevel,'statement',left(regexp_replace(query,'[[:space:]]+',' ','g'),70),
             'calls',calls,'rows',rows,'total_ms',round(total_exec_time::numeric),
             'mean_ms',round(mean_exec_time::numeric,2),'read_ms',round(shared_blk_read_time::numeric),
             'wal_mb',round(wal_bytes/1048576,1))
         FROM pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
         ORDER BY total_exec_time DESC LIMIT 10"
fi
pending=$(pending_count)
echo "final_pending=$pending"
[[ "$pending" == 0 ]] || rc=1
sql "SELECT json_build_object('raw_events',count(*),'replay_keys',(SELECT count(*) FROM expired_event_keys),'errors',count(*) FILTER(WHERE level='error'),'linked',count(issue_id),'issues',count(distinct issue_id),'p95_transaction_lag_ms',percentile_cont(0.95) within group(order by extract(epoch from (created_at-occurred_at))*1000)) FROM events"
sql "SELECT json_build_object('rollup_total',sum(events),'eligible',sum(requests),'failed',sum(failures),'4xx',sum(client_errors),'le500',sum(le_500)) FROM service_metrics"
# Each 100-event batch contributes 98 successes, one excluded 404 and one 503.
verified=$(sql "SELECT
    (SELECT count(*) FROM events) = sum(requests) - sum(le_500)
    AND (SELECT count(*) FROM expired_event_keys) = sum(le_500) + sum(client_errors)
    AND NOT EXISTS (
        SELECT FROM events WHERE (attributes->>'http_status_code')::int < 500
        AND (attributes->>'duration_ms')::float8 <= 500
    )
    AND (SELECT count(*) FROM events WHERE level='error' AND issue_id IS NOT NULL) = $batches
    AND (SELECT count(*) FROM issues) = least(4, $batches)
    AND (SELECT sum(occurrence_count) FROM issues) = $batches
    AND sum(events) = $batches * 100
    AND sum(requests) = $batches * 99
    AND sum(client_errors) = $batches
    AND sum(failures) = $batches
    FROM service_metrics")
if [[ "$left" != 0 || "$verified" != t || "$rc" != 0 ]]; then
    echo "FAIL: check k6 thresholds, queue drain, issue grouping and SLO totals" >&2
    exit 1
fi
echo "PASS mode=$mode events=$((batches * 100)) eligible=$((batches * 99)) failures=$batches"
