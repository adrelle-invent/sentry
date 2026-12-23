import { expect, it } from "vitest";
import { errorRate, measurement } from "@/components/charts/trend";

const point = {
  timestamp: "2026-01-01T00:00:00Z", total_count: 500, error_count: 50,
  warning_count: 0, info_count: 450, requests: 200, failures: 1, slow_requests: 20,
};

it("uses eligible requests instead of log counts for each trend", () => {
  expect(measurement(point, "Requests")).toBe(200);
  expect(measurement(point, "Failures")).toBe(1);
  expect(measurement(point, "Success")).toBe(99.5);
  expect(measurement(point, "Latency")).toBe(90);
  expect(measurement({ ...point, requests: 0 }, "Success")).toBeNull();
});

it("distinguishes a zero 5xx rate from a window without requests", () => {
  expect(errorRate(point)).toBe(0.5);
  expect(errorRate({ requests: 200, failures: 0 })).toBe(0);
  expect(errorRate({ requests: 0, failures: 0 })).toBeNull();
});
