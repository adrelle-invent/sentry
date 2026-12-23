import { MemoryRouter } from "react-router-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { Incident } from "@/lib/api";
import { Timeline } from "./Index";

it("shows opening impact and recovery without a burn rate breakdown", () => {
  const item: Incident = {
    id: "1", service_id: "checkout", service: "Checkout", environment: "production",
    related_issues: [{ id: "abc", title: "Timeout", requests: 12 }],
    objective: "latency", target: 95, severity: "critical",
    healthy_checks: 2, resolved_at: null,
    timeline: [{
      action: "opened", at: "2026-01-01T00:00:00Z", requests_5m: 150,
      rates: { 5: 16, 30: 16, 60: 14.4, 360: 2.4 },
    }],
  };
  const render = () => renderToStaticMarkup(
    <MemoryRouter><Timeline item={item} required={5} asOf={Date.parse("2026-01-01T00:32:00Z")} /></MemoryRouter>,
  );
  const html = render();
  expect(html).toContain('href="/issues?service_id=checkout&amp;id=abc"');
  expect(html).toContain('href="/reports?service_id=checkout"');
  expect(html).toContain("The SLO allows 5%");
  expect(html).toContain("120 of 150");
  const [overview, details] = html.split("</summary>");
  expect(overview).toContain("1 related issue");
  expect(overview).toContain("80% of requests exceeded 500 ms");
  expect(overview).toContain("32 minutes");
  expect(overview).not.toContain("<details open");
  expect(details).toContain("Incident timeline");
  expect(details).toContain("2/5 healthy checks");
  expect(details).toContain("Timeout");
  expect(html).not.toContain("Error budget burn");
  expect(html).not.toContain("×");
  expect(html).not.toContain("30-day SLO");
  item.objective = "success";
  item.target = 99.9;
  item.timeline[0].requests_5m = 1500;
  expect(render()).toContain("1.6% of requests failed");
  item.timeline[0].rates[5] = null;
  expect(render()).toContain("No data");
  item.related_issues = [];
  expect(render()).not.toContain("/issues?");
  item.resolved_at = "2026-01-01T00:10:00Z";
  const closed = render();
  expect(closed).toContain("Resolved");
  expect(closed).toContain("10 minutes");
  expect(closed).not.toContain("Recovering");
});
