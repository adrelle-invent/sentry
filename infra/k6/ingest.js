import http from "k6/http";
import exec from "k6/execution";
import { Counter } from "k6/metrics";
import { sleep } from "k6";

const retried = new Counter("retried_batches");
const accepted = new Counter("events_accepted");
const rejected = new Counter("events_rejected");
const batches = Number(__ENV.BATCHES);
const vus = Number(__ENV.VUS);
const interval = vus / Number(__ENV.BATCHES_PER_SECOND);
export const options = {
  scenarios: {
    ingestion: {
      executor: "shared-iterations",
      iterations: batches,
      vus,
      maxDuration: "45m",
    },
  },
  thresholds: {
    events_accepted: [`count==${100 * batches}`],
    events_rejected: ["count==0"],
  },
  summaryTrendStats: ["avg", "med", "p(95)", "p(99)", "max"],
};

export default function () {
  const started = Date.now();
  const batch = exec.scenario.iterationInTest;
  const occurred_at = new Date(started).toISOString();
  const events = [];
  for (let i = 0; i < 100; i++) {
    const id = batch * 100 + i;
    const failed = id % 100 === 0;
    const clientError = id % 100 === 10;
    const service = 1 + (batch % 4);
    events.push({
      workspace_id: "00000000-0000-4000-8000-000000000001",
      service_id: "10000000-0000-4000-8000-00000000000" + service,
      idempotency_key: "k6-" + id,
      trace_id: "trace-" + id,
      span_id: "span-" + id,
      occurred_at,
      event_type: "http.request.completed",
      level: failed ? "error" : clientError ? "warn" : "info",
      message: failed ? "Upstream timeout" : "Request completed",
      attributes: {
        http_method: "POST",
        http_endpoint: "/v1/checkout",
        http_status_code: failed ? 503 : clientError ? 404 : 200,
        duration_ms: failed ? 1500 : 10 + ((id * 17) % (350 + 50 * service)),
        release: "v1.2.0",
        ...(failed ? { exception_type: "Timeout" } : {}),
      },
    });
  }
  const body = JSON.stringify({ events });
  let count = 0;
  for (let attempt = 0; attempt <= Number(__ENV.RETRIES || 0); attempt++) {
    if (attempt > 0) {
      retried.add(1);
      sleep(Math.min(5, 0.1 * 2 ** (attempt - 1)) * (0.5 + Math.random()));
    }
    const res = http.post("http://127.0.0.1:3001/api/v1/events/batch", body, {
      headers: { "Content-Type": "application/json", "X-API-Key": __ENV.INGEST_KEY },
      timeout: "10s",
    });
    if (res.status === 202) {
      count = res.json("accepted_count");
      break;
    }
    if (![0, 429, 503].includes(res.status)) break;
  }
  accepted.add(count);
  rejected.add(100 - count);
  const remaining = interval - (Date.now() - started) / 1000;
  if (remaining > 0) sleep(remaining);
}

export function handleSummary(data) {
  const metrics = {};
  for (const key of [
    "iterations",
    "events_accepted",
    "events_rejected",
    "http_req_duration",
    "http_req_failed",
    "data_sent",
  ]) {
    metrics[key] = data.metrics[key].values;
  }
  metrics.retried_batches = data.metrics.retried_batches?.values?.count || 0;
  return {
    stdout:
      JSON.stringify({
        duration_ms: data.state.testRunDurationMs,
        ...metrics,
      }) + "\n",
  };
}
