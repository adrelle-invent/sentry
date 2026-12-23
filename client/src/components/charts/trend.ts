import type { TrendPoint } from "@/lib/api";

export const modes = ["Requests", "Failures", "Success", "Latency"] as const;
export type Series = typeof modes[number];

export function measurement(p: Pick<TrendPoint, "requests" | "failures" | "slow_requests">, mode: Series) {
  if (mode === "Requests") return p.requests;
  if (!p.requests) return null;
  if (mode === "Failures") return p.failures;
  const bad = mode === "Success" ? p.failures : p.slow_requests;
  return 100 * (p.requests - bad) / p.requests;
}

export function errorRate({ requests, failures }: Pick<TrendPoint, "requests" | "failures">) {
  return requests ? 100 * failures / requests : null;
}
