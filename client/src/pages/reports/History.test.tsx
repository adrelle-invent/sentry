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
  expect(html).not.toContain("100%");
});
