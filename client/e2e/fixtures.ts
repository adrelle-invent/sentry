import { test as base, expect } from "@playwright/test";
const now = new Date().toISOString();
const stats = {
  events: 85200,
  errors: 35,
  requests: 80300,
  failures: 34,
  client_errors: 150,
  success_percent: 99.958,
  latency_percent: 98.5,
  success_met: true,
  latency_met: true,
  budget_used_percent: 42,
  failures_allowed: 80,
  slow_requests: 1205,
  slow_requests_allowed: 4015,
  latency_budget_used_percent: 30,
  p50_ms: 50,
  p95_ms: 300,
  p99_ms: 500,
};
const objectives = {
  success_percent: 99.9,
  latency_percent: 95,
  latency_ms: 500,
  window_days: 30,
};
export const service = {
  id: "s",
  service_id: "s",
  slug: "checkout-api",
  name: "Checkout API",
  environment: "production",
  status: "active",
  current: stats,
  previous: stats,
  objectives,
};
const trend = Array.from({ length: 24 }, (_, i) => ({
  timestamp: new Date(Date.now() - (24 - i) * 3600000).toISOString(),
  error_count: [2, 3, 0, 4, 5, 2, 6, 2, 0, 1, 0, 7][i % 12],
  total_count: 1000,
  requests: 950,
  failures: i % 3,
  slow_requests: 12 + i,
  warning_count: 10,
  fatal_count: 0,
  info_count: 980,
}));
const token =
  "h." +
  Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }),
  ).toString("base64") +
  ".s";
const user = {
  id: "u",
  role: "owner",
  email: "olivia@example.org",
  workspace_id: "w",
  first_name: "Olivia",
  last_name: "Lee",
  is_active: true,
  email_verified_at: now,
};
const issue = {
  id: "34da35df-6db7-4608-8017-e703304dda3f",
  title: "Database connection pool timeout",
  status: "open",
  version: 0,
  severity: "CRI",
  category: "FH",
  occurrence_count: 14,
  scenario: "The app needs a connection to load an order.",
  observed_behavior: "The application reached its time limit 14 times.",
  root_cause: "Other requests may be holding connections for too long.",
  business_impact: "Customers may have to wait to see their orders.",
  risk_score: 9,
  endpoint: "/checkout",
  timestamp: now,
  evidence: { request_ids: [], attributes: {} },
  recommendations: ["Check which requests are taking the longest."],
};
const incident = {
  id: "inc",
  related_issues: [],
  service_id: "s",
  service: "Checkout API",
  severity: "critical",
  objective: "success",
  target: 99.9,
  environment: "production",
  healthy_checks: 2,
  timeline: [
    {
      action: "opened",
      at: now,
      rates: { "5": 16, "30": 18, "60": 15, "360": 6 },
      requests_5m: 1500,
    },
  ],
};
const prefs = { in_app: true, email: false };
const data: Record<string, unknown> = {
  "auth/me": user,
  "auth/login": { access_token: token },
  workspace: { id: "w" },
  services: [service],
  users: [user],
  "access-keys": [],
  "dashboard/overview": {
    services: [service], current: stats, evaluated_at: now, trend,
    incident_count: 1, incidents: [incident], issues: [issue],
  },
  "events/reports": {
    service_id: "s",
    trend,
    period: "24h",
    start: now,
    end: now,
    current: stats,
    previous: stats,
    objectives,
    services: [service],
  },
  incidents: { items: [incident], has_more: false, recovery_checks: 5 },
  issues: { items: [issue] },
  ["issues/" + issue.id + "/activity"]: {
    items: [],
    can_manage: true,
    status: "open",
    first_seen_at: now,
  },
  notifications: {
    unread_count: 0,
    items: [],
    preferences: { new_issue: prefs, degradation: prefs, recovery: prefs, regression: prefs },
  },
  events: {
    items: [
      {
        id: "1",
        service_id: "s",
        attributes: {},
        occurred_at: now,
        event_type: "request",
        level: "error",
        message: "Checkout failed",
        trace_id: "trace1",
        created_at: now,
      },
    ],
    next_cursor: null,
  },
  "events/alerts": [],
  "events/reliability": { percent: 99.5, target: 99, total: 100, errors: 1 },
  "events/trends": trend,
};
export { expect };
export const test = base.extend<{ signedIn: boolean }>({
  signedIn: [false, { option: true }],
  page: async ({ page, signedIn }, runTest) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/v1/**", (route) => {
      const key = new URL(route.request().url()).pathname.slice(
        "/api/v1/".length,
      );
      if (key === "notifications/stream") return route.fulfill({ status: 204 });
      if (!Object.hasOwn(data, key)) {
        errors.push("Unexpected request " + key);
        return route.abort();
      }
      return route.fulfill({ json: data[key] });
    });
    if (signedIn) {
      await page.goto("/login");
      await page.evaluate(
        (value) => sessionStorage.setItem("access_token", value),
        token,
      );
    }
    await runTest(page);
    expect(errors).toEqual([]);
  },
});
