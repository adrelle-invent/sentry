# Telemetry benchmarks

Use the default baseline after changing ingestion, workers or SLO accounting. Choose another mode only when its question matches the change.

| Mode | Question | Default workload | API processes / consumers |
| --- | --- | --- | --- |
| baseline | Does the pipeline drain under local Compose resource limits? | 2,000 events at up to 200/s, 2 virtual users | 1 / 1 |
| capacity | How much of the offered load reaches storage with more concurrency? | 30,000 events at up to 1,000/s, 4 virtual users | 2 / 4 |
| recovery | Does another consumer finish pending work after a crash? | 5,000 events at up to 1,000/s, 4 virtual users | 1 / 1 replacement |
| rollup | Does distributing metric writes reduce contention on one hot service? | Four alternating pgbench rounds of 40,000 events each | Database only |

## Run locally

From the repository root with Docker running, build the dependencies once. The scripts mount the current server source read-only. They start disposable PostgreSQL and Redis containers inside an isolated network with no published ports. They never target the configured Supabase database.

```bash
docker build -t infra-api server
bash infra/k6/run.sh
BENCH_MODE=capacity bash infra/k6/run.sh
BENCH_MODE=recovery bash infra/k6/run.sh
BENCH_MODE=rollup bash infra/k6/run.sh
```

Run one scenario at a time. Use `API_IMAGE` to select a different server image. Rebuild it after dependency changes.

## Interpret an ingestion run

Each authenticated batch contains 100 unique completed requests for one service. Batches rotate through four services. Each contains 98 successes, one excluded 404 and one 503 that counts against the success objective. The API should return 202 for ingestion. Test failures represent the monitored service.

The runner waits for API readiness and a heartbeat from each core worker role before load starts. It verifies k6 acceptance, retained event and replay key counts, issue links, occurrence count, distinct issues, SLO totals and an empty stream and pending list. A successful batch contributes 99 eligible requests and one failure. Any mismatch fails the run.

- **Throughput** comes from k6 events_accepted.rate. Virtual users wait for responses, so a slow API can deliver less than the requested rate even when every event succeeds.
- **HTTP p95** measures ingestion response time. Persistence and issue grouping happen asynchronously.
- **Database lag** covers only retained evidence and uses PostgreSQL transaction time minus the generated event time. This estimate excludes commit time. During a database lock it can substantially understate the delay.
- **Elapsed time to check** includes load generation, any crash injection, and polling until the queue drains and errors have issue links. It is an upper bound on time to drain from the start of the run.
- **Recovery** holds a database lock for 15 seconds, kills the only consumer after observing pending work, then starts a replacement. Redis stays alive. This tests consumer recovery only.

The baseline applies CPU and memory quotas to PostgreSQL, Redis and application containers. The other modes run without those quotas. A change between baseline and capacity includes different resource limits, so compare changes within the same mode. These runs exclude external network latency, TLS, archival and real notification providers.

## Compare storage and counter correctness

Run `bash infra/test-workers.sh` to compare 5,000 requests through direct raw inserts and the current worker. Both runs roll back after measurement. The script checks every counter by service and UTC minute and reports PostgreSQL row bytes for raw evidence and replay keys. Add both sizes when comparing storage. These figures exclude indexes, page overhead, WAL and the shared counter tables. The timing covers database writes before commit and excludes HTTP and Redis. Use k6 for end-to-end throughput.

## Compare a change

Keep the host, mode, image dependencies and event count fixed. Repeat the same workload before and after a change. Record the commit, parameters, achieved rate, HTTP p95, backlog and final counts together. Avoid treating a single passing run as a capacity limit.

For example, compare one and four consumers under the same offered load.

```bash
BENCH_MODE=capacity CONSUMERS=1 bash infra/k6/run.sh
BENCH_MODE=capacity CONSUMERS=4 bash infra/k6/run.sh
```

Override `BATCHES`, `BATCHES_PER_SECOND` and `VUS` to change the workload. Keep `RETRIES=0` for the default comparison. Set `PROFILE=1` for a separate PostgreSQL diagnostic run. Profiling changes timing.

The rollup comparison bypasses the API. It alternates a forced shared slot, two rounds with the production default, then the shared slot again. Compare database execution times and verify exact totals in every round. Its transactions per second are not comparable with HTTP ingestion rates.
