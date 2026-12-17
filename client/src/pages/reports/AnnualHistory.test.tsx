import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AnnualSummary } from "./AnnualHistory";

it("shows historical counts without claiming success for missing requests", () => {
  const html = renderToStaticMarkup(<AnnualSummary data={{
    year: 2024, events: 13, requests: 0, failures: 0,
    success_percent: null, latency_percent: null,
    opened: 2, recovered: 1, issue_count: 1, occurrences: 13,
    issues: [{ id: "1", service: "Search", title: "Pool exhausted", status: "resolved", occurrences: 13 }],
  }} />);
  expect(html).toContain("13 occurrences");
  expect(html).toContain("Pool exhausted");
  expect(html).toContain("No eligible requests");
  expect(html).not.toContain("100%");
});
