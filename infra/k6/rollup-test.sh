# Sourced by run.sh only after creating and seeding the disposable database.
# Keep all writers on one service. Vary only the number of minute buckets.
docker exec -i "$db" sh -c 'cat > /tmp/rollup.sql' <<'SQL'
INSERT INTO events (workspace_id, service_id, idempotency_key, occurred_at,
                    event_type, level, message, attributes)
SELECT '00000000-0000-4000-8000-000000000001',
       '10000000-0000-4000-8000-000000000001', gen_random_uuid()::text,
       timestamptz '2026-01-01 00:00:00+00' + (:client_id * :split) * interval '1 minute',
       'http.request.completed', 'info', 'Request completed',
       '{"http_method":"GET","http_endpoint":"/orders","http_status_code":200,"duration_ms":120}'
FROM generate_series(1,500);
SQL

for split in 0 1 1 0; do
    buckets=$((1 + 3 * split))
    echo "writers=4 buckets=$buckets"
    sql 'TRUNCATE events, service_metrics'
    sql 'SELECT pg_stat_statements_reset()'
    docker exec "$db" pgbench -U postgres -n -c 4 -j 4 -t 20 -D split="$split" -f /tmp/rollup.sql postgres
    sql "SELECT json_build_object('top_level',toplevel,'calls',sum(calls),
             'rows',sum(rows),'total_ms',round(sum(total_exec_time)::numeric,1),
             'mean_ms',round((sum(total_exec_time)/sum(calls))::numeric,2))
         FROM pg_stat_statements
         WHERE (toplevel AND query LIKE 'INSERT INTO events %')
            OR (NOT toplevel AND query LIKE '%INSERT INTO service_metrics %')
         GROUP BY toplevel ORDER BY toplevel DESC"
    verified=$(sql "SELECT (SELECT count(*) FROM events)=40000
                     AND count(*)=$buckets AND min(events)=40000/$buckets
                     AND max(events)=40000/$buckets AND sum(requests)=40000
                     AND sum(le_500)=40000 AND sum(failures)=0 FROM service_metrics")
    [[ "$verified" == t ]] || { echo 'Rollup mismatch' >&2; exit 1; }
done
