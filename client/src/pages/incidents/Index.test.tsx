import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { Incident } from "@/lib/api";
import { Timeline } from "./Index";

it("shows the original latency target, burn and recovery progress", () => {
  const item: Incident = {
    id: "1", service: "Checkout", environment: "production",
    objective: "latency", target: 98, severity: "critical",
    healthy_checks: 2, resolved_at: null,
    timeline: [{
      action: "opened", at: "2026-01-01T00:00:00Z", requests_5m: 120,
      rates: { 5: 18, 30: 16, 60: 15, 360: 1 },
    }],
  };
  const html = renderToStaticMarkup(<Timeline item={item} required={5} />);
  expect(html).toContain("98% of requests within 500 ms");
  expect(html).toContain("Recovering · 2/5");
  expect(html).toContain("60m 15.0×");
  item.resolved_at = "2026-01-01T00:10:00Z";
  const closed = renderToStaticMarkup(<Timeline item={item} required={5} />);
  expect(closed).toContain("Resolved");
  expect(closed).not.toContain("Recovering");
});
