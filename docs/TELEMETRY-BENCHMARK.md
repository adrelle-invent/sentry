# Local ingestion benchmark

## Current profiles

Use `BENCH_MODE=baseline BATCHES=10 BATCHES_PER_SECOND=2 bash infra/k6/run.sh` for a small smoke test with Compose CPU and memory limits, one Uvicorn process and one consumer. The default `capacity` mode uses two API processes and four consumers without container quotas. Both start the incident worker alongside the auditor and outbox. Neither runs the development reloader or optional archive worker. The measurements below predate the incident worker addition.

## Method

Each k6 iteration sends 100 unique request completions in one batch to the real API. Eight virtual users share the iterations and pace themselves. The configured rate is a ceiling. Slow requests and retry backoff reduce offered load. Four services receive equal traffic across the long runs. Each batch simulates 98 successful completions, one 404 and one 503. Those statuses describe the monitored service. Ingestion itself should return HTTP 202.

The test uses an isolated Docker network namespace with loopback only. Docker reported 12 logical CPUs and 13.6 GiB of RAM. The load generator, two Uvicorn processes, four event consumers, issue worker, outbox worker, Redis 8.6 and PostgreSQL 18 share the host. k6 version was 2.4.0. No Compose CPU quotas, external database, TLS, AI or notification provider traffic are involved. The test exercises four repeated issue fingerprints. More diverse payloads and higher cardinality can change results.

## Reproduce

Build the API image and run from the repository root with Bash and Docker. The runner creates and removes disposable containers. It mounts an empty server environment file and cannot target the configured database.

```sh
docker compose -f infra/docker-compose.yml build api
BATCHES=1000 BATCHES_PER_SECOND=80 bash infra/k6/run.sh
BATCHES=20000 BATCHES_PER_SECOND=50 bash infra/k6/run.sh
TUNED=1 RETRIES=12 BATCHES=20000 BATCHES_PER_SECOND=50 bash infra/k6/run.sh
```

The middle command deliberately tests backpressure and exits nonzero for rejected events. The final command uses an 8 GiB WAL target, a 15-minute checkpoint timeout and 512 MiB of shared buffers in the disposable database. It retains PostgreSQL durability settings. Each virtual user can retry a batch up to 12 times after transport errors, HTTP 429 or 503, reusing keys with exponential backoff and jitter. Two variables changed together, so this comparison cannot isolate the effect of PostgreSQL tuning.

## Results

| Scenario | Accepted / offered | Accepted per second | HTTP p95 / p99 | Verified rows | Start to drain |
| --- | ---: | ---: | ---: | ---: | ---: |
| Short burst | 100,000 / 100,000 | 7,609 | 119.54 / 204.25 ms | 100,000 | 18.59 s |
| Default database, no retries | 1,832,300 / 2,000,000 | 4,540 | 90.88 / 174.19 ms | Unverified | Unverified |
| Tuned database, retries enabled | 2,000,000 / 2,000,000 | 4,917 | 132.90 / 212.54 ms | 2,000,000 | 412.72 s |

The default run reached the 100,000-entry queue cap. It rejected 1,677 batches (8.385%) and the shell runner failed during final verification. Its HTTP latency includes rejected requests. The last sampled rollup contained 1,747,700 events. The tuned run executed a fixed copy of the runner and completed all checks.

The tuned run took 406.72 seconds to submit all batches. No retries were needed. Counting startup of k6, polling and queue drain through issue grouping gives **4,846 events per second**. The final stream length and pending count were zero. PostgreSQL contained 2,000,000 events and the minute counters summed to the same number. All 20,000 errors linked to four issues. Of 1,980,000 eligible requests, 20,000 failed and 1,898,274 finished within 500 ms. Another 20,000 were excluded 4xx responses.

The highest sampled queue depth was 98,000, close to the 100,000 limit. The p95 interval from the producer timestamp to PostgreSQL transaction start was 11.86 seconds, compared with 1.89 seconds in the short burst. This interval includes producer and queue delay and excludes commit time. The drain measurement includes roughly five-second polling intervals. HTTP timing ends when Redis accepts the batch.

Use the measured rates as a single-host reference. Repeat with representative payload sizes, deployment quotas and sustained traffic before setting capacity or freshness commitments. Redis loss before database persistence remains possible. Keep bounded producer retries and monitor queue age and backlog.

[Machine-readable results](../infra/k6/results.json) · [Event schema and objectives](TELEMETRY-PIPELINE.md)

## Worker recovery and short baseline (2026-12-16)

Run these separately with the same image as above.

```sh
BATCHES=1000 BATCHES_PER_SECOND=80 bash infra/k6/run.sh
RECOVERY=1 BATCHES=100 bash infra/k6/run.sh
```

The four-consumer burst accepted 100,000 events without retries or rejections at 7,843 events/s. HTTP p95 was 72.44 ms. The run took 16.896 seconds through drain (5,919 events/s including polling). All 100,000 rows and rollup counts matched, with 1,000 errors linked to four issues. This short run does not establish sustained capacity.

Recovery mode forces a single consumer and temporarily blocks inserts into the disposable events table. This keeps producer key lookups available. After Redis reports pending entries, the runner kills the consumer, resumes PostgreSQL and starts a replacement. The test fails if it cannot observe pending work, if the stream or pending list remains nonempty, or if persisted events, rollup totals or issue occurrence counts disagree with the workload.

The recovery run interrupted 100 pending entries. All 10,000 accepted events persisted, the rollup totaled 10,000 and all 100 errors linked to four issues. The stream and pending list drained in 36.215 seconds from test start, including the 30-second minimum idle period for reclaim. This exercises a crash before persistence. Redis loss and crashes between commit and acknowledgement need separate tests.

## Profiling event writes

Run the same workload on a fresh disposable database for each schema revision.

```sh
PROFILE=1 RETRIES=12 BATCHES=6000 BATCHES_PER_SECOND=100 bash infra/k6/run.sh
```

This enables PostgreSQL statement statistics and I/O timing only in the benchmark database. The runner samples active backend waits alongside queue depth, then prints the ten statements with the highest cumulative execution time. Different insert batch sizes appear separately. Times can overlap across workers and include waits. The WAL figures use MiB. Samples can miss brief spikes.

The workload offers up to 10,000 events/s with four consumers. A retry can produce several HTTP attempts for one logical batch. Compare successful events through drain, retries and persistence delay together. This test uses the default database settings with durability enabled.

### Local results on 2026-12-16

Repeat the profile command with `MAX_WAL_MB=2048` to change only the disposable PostgreSQL WAL target. The runner rejects using this override together with `TUNED=1`.

| WAL target | Accepted/s | Through drain/s | Drain from start | HTTP p95 | Producer to transaction start p95 | Batch retries |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Default | 7,762 | 6,912 | 86.801 s | 40.68 ms | 23.93 s | 93 |
| 2 GiB | 6,323 | 5,986 | 100.228 s | 49.96 ms | 41.31 s | 254 |

Both runs reached the 100,000-entry cap and eventually persisted 600,000 events with 600,000 rollup counts, 6,000 errors linked to four issues and zero pending entries. Neither sustained the requested rate. The 500-row event inserts averaged 176 ms and 203 ms respectively, including lock waits and trigger work. Active sessions repeatedly waited on WAL writes, syncs and other transactions. The default run logged a WAL checkpoint near the stall. The second stalled without a logged WAL-triggered checkpoint. Host I/O pressure varied, so one run per setting cannot establish a causal throughput difference.

Keep database defaults unchanged. Next measure WAL write and sync latency alongside blocking transactions under repeated fixed-rate loads. Compare queue growth across rates before selecting a throughput target for this host.

## Isolating minute counter contention

The original experiment used pgbench against revision `f812db7a51ee`. This mode skips the HTTP workload and application workers. Each round starts with empty event and counter tables in the disposable database. Four concurrent sessions each commit 20 batches of 500 successful requests for the same service. In the shared case, all sessions use the same minute. In the split case, each session writes a different minute. The insert trigger remains enabled throughout. The runner checks raw counts, bucket counts, successful requests, failures and the 500 ms latency counter after every round.

| Round | Minute buckets | Mean trigger SQL per batch | Mean event insert including trigger | Committed batches/s |
| --- | ---: | ---: | ---: | ---: |
| Shared | 1 | 16.93 ms | 36.35 ms | 80.49 |
| Split | 4 | 1.45 ms | 26.78 ms | 71.73 |
| Split | 4 | 1.42 ms | 25.32 ms | 83.49 |
| Shared | 1 | 15.68 ms | 34.83 ms | 82.62 |

The nested counter upsert took about 11 times longer with concurrent writes to the same row. Splitting the buckets did not consistently raise committed throughput. These short database-only rounds use generated keys, simple payloads and one service. They isolate the cost of shared updates and cannot predict application throughput. A transaction also has commit costs outside the measured insert statement.

With `PROFILE=1`, nested statement tracking includes the counter upsert in the full pipeline profile. The reported `rollup_ms` is part of `insert_ms`. Never add them together. Both are cumulative across concurrent workers and include waits.

The full pipeline check used `PROFILE=1 RETRIES=12 BATCHES=3000 BATCHES_PER_SECOND=100 bash infra/k6/run.sh`. Across 1,140 trigger calls, the upsert consumed 40,449.4 of 57,647.1 cumulative insert milliseconds (70.2%). This includes contention and time spent computing counters. It does not imply a 70% throughput gain from moving the trigger. The API accepted 300,000 events without retries at 9,841 events/s. Drain took 36.108 seconds from start (8,308 events/s including polling). All 300,000 rows and counters matched and all 3,000 errors linked to four issues. The final stream and pending list were empty.

### Counter slots in revision c0fb312a7b90

Run `ROLLUP_TEST=1 bash infra/k6/run.sh` for the updated comparison. All four sessions now write the same service and minute. The runner alternates a forced shared slot with the production connection-based default in the same round order. In the two default rounds four distinct slots received writes. Counter SQL averaged 1.90 and 1.86 ms per batch, versus 32.99 and 49.62 ms in the forced shared rounds. Commit throughput still varied with storage performance.

| Full pipeline | Events/s through drain | Transaction start delay p95 | Counter SQL / insert time | Batch retries |
| --- | ---: | ---: | ---: | ---: |
| 300,000 events | 8,872 | 0.53 s | 5.7% | 0 |
| 600,000 events | 8,283 | 16.88 s | 5.6% | 108 |

Use the profile command above with 3,000 or 6,000 batches. The runs drained in 33.813 and 72.438 seconds. Both reconciled all events, request counters and error links. The longer run reached the queue cap and sampled WAL waits. Short runs and host I/O variability limit comparisons. Sustained 10,000 events/s remains unverified.


## Authenticated ingestion

The runner issues a disposable API key for the four benchmark services. Earlier runs predate the authorization lookup. With `BATCHES=1000 BATCHES_PER_SECOND=80`, the local run accepted all 100,000 events without retries at 7,730 events/s, HTTP p95 116.84 ms. The pipeline drained in 16.447 seconds with all counts reconciled. This is a short burst measurement.

With `RECOVERY=1 BATCHES=100`, a PostgreSQL share lock blocked event inserts for 15 seconds while allowing key verification. The worker was stopped with 100 pending entries. The replacement drained all 10,000 events in 40.562 seconds from test start. All 100 errors linked to four issues. Both the stream and pending list ended empty.

## Issue lifecycle check

After revision `7ac31e5129b6`, the authenticated 100,000-event burst at 80 batches/s accepted 6,772 events/s without retries, compared with 7,730 in the prior run. HTTP p95 was 165.79 ms. The workload drained in 17.444 seconds with all 100,000 event rows and counter totals reconciled, 1,000 errors linked to four issues, and no pending entries. This workload exercises open issues only. It does not measure regression-heavy traffic. The runs were single samples on a shared host, so the difference cannot be attributed to one change.
