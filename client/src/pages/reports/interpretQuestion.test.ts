import { expect, it } from "vitest";
import { interpret, validateRange } from "./interpretQuestion";

const scope = { start: "2026-11-24", end: "2026-12-23" };
const services = [{ id: "s", name: "Demo · Checkout", slug: "demo-checkout" }];
const ask = (q: string) => interpret(q, scope, services, scope.end);

it.each([
  ["in 7 days summarize reliability", "2026-12-17", "2026-12-23", "summary"],
  ["in 2025, summarize reliablity on january first week", "2025-01-01", "2025-01-07", "summary"],
  ["Summarize the first week of January 2025", "2025-01-01", "2025-01-07", "summary"],
  ["Incidents last month", "2026-11-01", "2026-11-30", "incidents"],
  ["What happened yesterday?", "2026-12-22", "2026-12-22", "summary"],
  ["Most frequent issues last week", "2026-12-14", "2026-12-20", "issues"],
  ["Previous fixes in 2024", "2024-01-01", "2024-12-31", "fixes"],
  ["Summarize 2024-02-29 to 2024-03-02", "2024-02-29", "2024-03-02", "summary"],
])("interprets %s", (question, start, end, intent) => {
  expect(ask(question)).toMatchObject({ start, end, intent });
});

it("resolves a service name and keeps issue search terms separate", () => {
  expect(ask("How reliable was Checkout in Q2 2025?")).toMatchObject({
    start: "2025-04-01", end: "2025-06-30", service_id: "s", intent: "summary",
  });
  expect(ask("Have we seen gateway timeouts this year?").query).toBe("have we seen gateway timeouts");
});

it("rejects future, reversed and excessive ranges", () => {
  expect(() => ask("Summarize the last 10 years")).toThrow(/one year/);
  expect(() => ask("Summarize 2027")).toThrow();
  expect(() => validateRange("2024-01-01", "2025-01-01", scope.end)).toThrow();
  expect(() => validateRange("2024-01-02", "2024-01-01", scope.end)).toThrow();
});
