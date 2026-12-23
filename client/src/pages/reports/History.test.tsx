import { MemoryRouter } from "react-router-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import HistoryAnswer from "./HistoryAnswer";

it("shows retained issue evidence without claiming success for missing requests", () => {
  const html = renderToStaticMarkup(<MemoryRouter><HistoryAnswer data={{
    start: "2024-01-01", end: "2024-01-07", intent: "summary", summary: null,
    events: 13, requests: 0, failures: 0, daily: [], incidents: [],
    success_percent: null, latency_percent: null,
    opened: 2, recovered: 1, issue_count: 1, occurrences: 13,
    issues: [{ id: "1", service_id: "s", service: "Search", title: "Pool exhausted", status: "resolved", occurrences: 13 }],
  }} /></MemoryRouter>);
  expect(html).toContain("13 occurrences");
  expect(html).toContain("/issues?id=1&amp;service_id=s");
  expect(html).toContain("No eligible requests");
  expect(html).toMatch(/Request success.*?<strong[^>]*>No data<\/strong>/);
  expect(html).toMatch(/Within 500 ms.*?<strong[^>]*>No data<\/strong>/);
  expect(html).toContain("13 · 100.0%");
});

it("includes unlisted issue occurrences in the distribution and hides unrelated incident results", () => {
  const html = renderToStaticMarkup(<MemoryRouter><HistoryAnswer data={{
    start: "2025-01-01", end: "2025-01-30", intent: "issues", summary: null,
    events: 100, requests: 10, failures: 0, daily: [],
    success_percent: 100, latency_percent: 100, opened: 1, recovered: 0,
    incidents: [{ id: "i", service: "Billing", objective: "latency", severity: "critical",
      opened_at: "2025-01-02", resolved_at: null }],
    issue_count: 12, occurrences: 80,
    issues: Array.from({length: 10}, (_, i) => ({
      id: String(i), service_id: "s", service: "API", title: "Timeout " + i,
      status: "open", occurrences: i < 4 ? 10 : 5,
    })),
  }} /></MemoryRouter>);
  expect(html).toContain("Other issues");
  expect(html).toContain("40 · 50.0%");
  expect(html).toContain("10 · 12.5%");
  expect(html).not.toContain("Billing");
  expect(html).not.toContain("Request trends");
});
