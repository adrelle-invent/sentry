# Sourced by run.sh only after creating and seeding the disposable database.
# Keep all writers on one service. Compare a forced shared slot with the production default.
docker exec -i "$db" sh -c 'cat > /tmp/rollup.sql' <<'SQL'
INSERT INTO events (workspace_id, service_id, idempotency_key, occurred_at,
                    event_type, level, message, attributes)
SELECT '00000000-0000-4000-8000-000000000001',
       '10000000-0000-4000-8000-000000000001', gen_random_uuid()::text,
       timestamptz '2026-01-01 00:00:00+00',
       'http.request.completed', 'info', 'Request completed',
       '{"http_method":"GET","http_endpoint":"/orders","http_status_code":200,"duration_ms":120}'
FROM generate_series(1,500);
SQL

slot_default=$(sql "SELECT column_default FROM information_schema.columns
                     WHERE table_schema='public' AND table_name='events' AND column_name='metric_slot'")
for mode in shared default default shared; do
    echo "writers=4 mode=$mode"
    expr=$slot_default
    if [[ "$mode" == shared ]]; then expr=0; fi
    sql "ALTER TABLE events ALTER COLUMN metric_slot SET DEFAULT $expr"
    sql 'TRUNCATE events, service_metrics'
    sql 'SELECT pg_stat_statements_reset()'
    docker exec "$db" pgbench -U postgres -n -c 4 -j 4 -t 20 -f /tmp/rollup.sql postgres
    sql "SELECT json_build_object('top_level',toplevel,'calls',sum(calls),
             'rows',sum(rows),'total_ms',round(sum(total_exec_time)::numeric,1),
             'mean_ms',round((sum(total_exec_time)/sum(calls))::numeric,2))
         FROM pg_stat_statements
         WHERE (toplevel AND query LIKE 'INSERT INTO events %')
            OR (NOT toplevel AND query LIKE '%INSERT INTO service_metrics %')
         GROUP BY toplevel ORDER BY toplevel DESC"
    echo "slots=$(sql 'SELECT count(*) FROM service_metrics')"
    verified=$(sql "SELECT (SELECT count(*) FROM events)=40000
                     AND sum(events)=40000 AND sum(requests)=40000
                     AND sum(le_500)=40000 AND sum(failures)=0 FROM service_metrics")
    [[ "$verified" == t ]] || { echo 'Rollup mismatch' >&2; exit 1; }
done
echo "PASS mode=rollup rounds=4 events_per_round=40000"
