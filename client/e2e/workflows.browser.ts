import { test, expect, service } from "./fixtures.ts";
import type { Page } from "@playwright/test";

async function login(page: Page) {
  await page.getByLabel("Email Address").fill("olivia@example.org");
  await page.getByLabel("Password", { exact: true }).fill("sample-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("visitors can inspect an incident from baseline through recovery", async ({ page }) => {
  await page.goto("/");
  const preview = page.getByRole("region", { name: "Checkout incident walkthrough" });
  await expect(preview.getByText("Critical · 14:21 UTC")).toBeVisible();
  await expect(preview.getByText("20.00%", { exact: true })).toBeVisible();
  await expect(preview.getByText("1.68%", { exact: true })).toBeVisible();
  await preview.getByRole("button", { name: "Baseline" }).click();
  await expect(preview.getByText("Healthy · 14:16 UTC")).toBeVisible();
  await expect(preview.getByText("0.04%", { exact: true })).toBeVisible();
  await preview.getByRole("button", { name: "Recovery" }).click();
  await expect(preview.getByText("Resolved · 14:30 UTC")).toBeVisible();
  await expect(preview.getByText("0.00%", { exact: true })).toBeVisible();
  await expect(preview.getByText("1.68%", { exact: true })).toBeVisible();
});

test("footer social icons show a keyboard focus ring", async ({ page }) => {
  await page.goto("/");
  const footer = page.getByRole("contentinfo");
  const icons = footer.getByRole("list", { name: "Social media" }).getByRole("link");
  await footer.getByRole("link", { name: "AD. Sentry home" }).focus();
  await expect(icons.first()).toBeVisible();
  for (const icon of await icons.all()) {
    await page.keyboard.press("Tab");
    await expect(icon).toBeFocused();
    await expect(icon).toHaveCSS("box-shadow", /0px 0px 0px 1px, .*0px 0px 0px 3px/);
    await expect(icon).toHaveAttribute("href", "#");
  }
});

test("architecture traces incident, issue and inbox workflows", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Explore architecture" }).click();
  await expect(page).toHaveURL(/#workflow$/);
  const diagram = page.getByRole("region", { name: "System architecture" });
  await expect(diagram.getByText("SLO evaluator")).toBeVisible();
  await diagram.getByRole("button", { name: "Issues" }).click();
  await expect(diagram.getByText("Issue auditor")).toBeVisible();
  await diagram.getByRole("button", { name: "Notifications" }).click();
  await expect(diagram.getByText("Redis Pub/Sub")).toBeVisible();
  await expect(diagram.getByText("Web browser")).toBeVisible();
});

test("public budgets depend on entered traffic and round down to whole requests", async ({
  page,
}) => {
  await page.goto("/");
  const budget = page.getByRole("link", { name: "Calculate your budget" });
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.reload();
    await page.getByRole("banner").getByRole("link", { name: "Sign in" }).focus();
    await page.keyboard.press("Tab");
    await expect(budget).toBeFocused();
    await expect(budget).toHaveCSS("box-shadow", /0px 0px 0px 3px/);
  }
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#calculator$/);
  const volume = page.getByLabel("Eligible requests");
  await expect(volume).toHaveValue("1000000");
  await volume.fill("-4");
  await expect(page.getByRole("alert")).toBeVisible();
  await volume.fill("1999");
  await expect(page.getByRole("status")).toHaveText([
    "1 server failure allowed",
    "99 requests over 500 ms allowed",
  ]);
  await page.getByRole("button", { name: "99.99%" }).click();
  await expect(page.getByRole("status").first()).toHaveText(
    "0 server failures allowed",
  );
});
test("a failed login cannot open the console", async ({ page }) => {
  await page.route("**/auth/login", (r) =>
    r.fulfill({
      status: 401,
      json: {
        errors: [
          { code: "UNAUTHORIZED", message: "Invalid email or password" },
        ],
      },
    }),
  );
  await page.goto("/login");
  await login(page);
  await expect(page.getByRole("alert")).toContainText(
    "Invalid email or password",
  );
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/login$/);
});

test("password visibility preserves input without submitting", async ({
  page,
}) => {
  await page.goto("/login");
  const field = page.getByLabel("Password", { exact: true });
  await field.fill("test password");
  for (const [name, type] of [
    ["Show password", "text"],
    ["Hide password", "password"],
  ]) {
    await page.getByRole("button", { name }).click();
    await expect(field).toHaveAttribute("type", type);
    await expect(field).toHaveValue("test password");
  }
});

test("sign in returns to the protected route and sign out clears access", async ({
  page,
}) => {
  await page.goto("/incidents");
  await login(page);
  await expect(
    page.getByRole("heading", { name: "Incidents", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
});

test("unverified login offers token-based resend and prevents double sends", async ({
  page,
}) => {
  await page.route("**/auth/login", (route) =>
    route.fulfill({
      status: 403,
      json: {
        errors: [{ code: "EMAIL_UNVERIFIED", message: "Verify email" }],
        data: { email: "olivia@example.org", resend_token: "pending" },
      },
    }),
  );
  await page.route("**/auth/resend-verification", (route) =>
    route.fulfill({ json: { accepted: true } }),
  );
  await page.goto("/login");
  await login(page);
  await expect(page.getByText("olivia@example.org")).toBeVisible();
  await expect(page.locator("input")).toHaveCount(0);
  const resend = page.waitForRequest("**/auth/resend-verification");
  await page.getByRole("button", { name: "Resend Verification Email" }).click();
  expect((await resend).postDataJSON()).toEqual({ token: "pending" });
  await expect(page.getByRole("button", { name: /Resend in/ })).toBeDisabled();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("verification requires confirmation and removes the token from the URL", async ({
  page,
}) => {
  await page.route("**/auth/verify-email", (r) =>
    r.fulfill({ json: { verified: true } }),
  );
  await page.goto("/verify-email#token=sample");
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(
    page.getByRole("heading", { name: "Email verified" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/verify-email$/);
  await page.reload();
  await expect(page).toHaveURL(/\/login$/);
});

test("password recovery validates confirmation and returns to sign in", async ({
  page,
}) => {
  await page.route("**/auth/forgot-password", (r) =>
    r.fulfill({ json: { delivery: "email" } }),
  );
  await page.route("**/auth/reset-password", (r) => r.fulfill({ json: {} }));
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await page.getByLabel("Account email").fill("olivia@example.org");
  await page.getByRole("button", { name: "Request reset link" }).click();
  await expect(page.getByRole("status")).toContainText("check your email");
  await page.goto("/reset-password#token=sample");
  await page.getByLabel("New password", { exact: true }).fill("first-password");
  const confirmation = page.getByLabel("Confirm new password");
  await confirmation.fill("other-password");
  const submit = page.getByRole("button", { name: "Reset password" });
  await submit.click();
  await expect(page.getByRole("alert")).toHaveText("Passwords do not match.");
  await confirmation.fill("first-password");
  await submit.click();
  await expect(page.getByRole("status")).toContainText("Password updated");
});

test.describe("console", () => {
  test.use({ signedIn: true });
  test("mobile menu traps focus, closes on escape and navigates", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/dashboard");
    const menu = page.getByRole("button", { name: "Open navigation" });
    await menu.click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    const close = drawer.getByRole("button", { name: "Close navigation" });
    await close.focus();
    await page.keyboard.press("Shift+Tab");
    await expect(
      drawer.getByRole("button", { name: "Account menu" }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await menu.click();
    await drawer.getByRole("link", { name: "Settings" }).click();
    await expect(drawer).toHaveCount(0);
    await expect(page.locator("h1")).toHaveText("Settings");
  });
  test("account menu switches settings views from a compact sidebar and mobile drawer", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    const account = page.getByRole("button", { name: "Account menu" });
    await account.click();
    await page.getByRole("link", { name: "My account" }).click();
    await expect(page.getByLabel("Verified email")).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("button", { name: "Open navigation" }).click();
    await account.click();
    await page.getByRole("link", { name: "Workspace settings" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Workspace", exact: true })).toHaveAttribute("aria-pressed", "true");
  });
  test("account theme survives reload and verified email stays read-only", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/settings");
    await page.getByRole("button", { name: "My account" }).click();
    await expect(page.getByLabel("Verified email")).not.toBeEditable();
    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await page.reload();
    await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  });
  test("event filtering, keyboard inspection and focus return", async ({
    page,
  }) => {
    await page.goto("/events");
    const search = page.getByPlaceholder("Message or trace ID…");
    await search.fill("missing");
    await expect(page.getByText("No matching events")).toBeVisible();
    await search.fill("trace1");
    const event = page.getByRole("button", { name: "Checkout failed" });
    await event.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(event).toBeFocused();
  });
  test("verified users skip the verification page and can collapse navigation", async ({
    page,
  }) => {
    await page.goto("/verify-email");
    await expect(page).toHaveURL(/\/dashboard$/);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(
      page.getByRole("button", { name: "Expand sidebar" }),
    ).toHaveAttribute("aria-expanded", "false");
    await page.getByRole("button", { name: "Notifications" }).click();
    await expect(page.getByText("No notifications yet")).toBeVisible();
    await page.getByRole("link", { name: "View all alerts" }).click();
    await expect(page.locator("h1")).toHaveText("Alerts");
  });
});

test.describe("workspace safeguards", () => {
  test.use({ signedIn: true });
  test("failed refresh keeps the last dashboard and allows retry", async ({
    page,
  }) => {
    await page.goto("/dashboard");
    const service = page.getByText("Checkout API", { exact: true }).first();
    await expect(service).toBeVisible();
    await page.route("**/dashboard/overview**", (route) =>
      route.fulfill({ status: 503, json: {} }),
    );
    const refresh = page.getByRole("button", { name: "Refresh" });
    await refresh.click();
    await expect(page.getByRole("alert")).toContainText(
      "last successful update",
    );
    await expect(service).toBeVisible();
    await page.unroute("**/dashboard/overview**");
    await refresh.click();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
  test("editing a user locks email and excludes passwords", async ({
    page,
  }) => {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Edit Olivia Lee" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Email")).toHaveAttribute("readonly", "");
    await expect(dialog.locator("input[type=password]")).toHaveCount(0);
  });
  test("adding a user requires matching passwords and focuses confirmation", async ({
    page,
  }) => {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Add user" }).click();
    const dialog = page.getByRole("dialog");
    for (const [label, value] of [
      ["First name", "Sam"],
      ["Last name", "Lee"],
      ["Email", "sam@example.org"],
      ["Password", "first-password"],
      ["Confirm password", "other-password"],
    ]) {
      await dialog.getByLabel(label, { exact: true }).fill(value);
    }
    await dialog.locator("button[type=submit]").click();
    await expect(dialog.getByText("Passwords do not match.")).toBeVisible();
    await expect(dialog.getByLabel("Confirm password")).toBeFocused();
  });
  test("members see personal settings without workspace administration", async ({
    page,
  }) => {
    await page.route("**/auth/me", (route) =>
      route.fulfill({
        json: {
          id: "member",
          email: "member@example.org",
          first_name: "Sam",
          last_name: "Lee",
          role: "member",
          email_verified_at: new Date().toISOString(),
        },
      }),
    );
    await page.goto("/settings");
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("link", { name: "Workspace settings" })).toHaveCount(0);
    await page.getByRole("link", { name: "My account" }).click();
    await expect(page.getByLabel("Verified email")).toHaveValue(
      "member@example.org",
    );
    await expect(page.getByRole("button", { name: "Add user" })).toHaveCount(0);
  });
});

test("installed app and browser icons use the AD. Sentry brand", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const manifestURL = await page
    .locator('link[rel="manifest"]')
    .evaluate((el) => (el as HTMLLinkElement).href);
  const manifest = await (await request.get(manifestURL)).json();
  expect(manifest).toMatchObject({
    name: "AD. Sentry",
    short_name: "AD. Sentry",
    start_url: "../",
  });
  const icons = await page
    .locator('link[rel="icon"],link[rel="apple-touch-icon"]')
    .evaluateAll((links) =>
      links.map((link) => (link as HTMLLinkElement).href),
    );
  expect(icons.length).toBeGreaterThan(0);
  expect(manifest.icons).toHaveLength(2);
  for (const icon of manifest.icons)
    icons.push(new URL(icon.src, manifestURL).href);
  for (const url of icons) {
    const response = await request.get(url);
    expect(response.ok(), url).toBe(true);
    expect(response.headers()["content-type"], url).toMatch(/^image\//);
  }
});

test.describe("dashboard API responses", () => {
  test.use({ signedIn: true });
  test("shows 24-hour traffic without requesting the full report", async ({ page }) => {
    const reports: string[] = [];
    page.on("request", req => {
      if (req.url().includes("/events/reports")) reports.push(req.url());
    });
    await page.goto("/dashboard");
    const traffic = page.getByRole("slider", { name: /Eligible requests · 24h/ });
    await expect(traffic).toHaveAttribute("aria-valuetext", /· 950$/);
    const rate = page.getByRole("slider", { name: /HTTP 5xx rate · 24h/ });
    await rate.press("Home");
    await expect(rate).toHaveAttribute("aria-valuetext", /0.000%$/);
    await expect(page.getByText("58.0%")).toBeVisible();
    expect(reports).toEqual([]);
    const incident = page.getByRole("heading", { name: "Active incidents" });
    const issues = page.getByRole("heading", { name: "Recent open issues" });
    const top = (el: typeof incident) => el.evaluate(node => node.getBoundingClientRect().top);
    expect(await top(incident)).toBe(await top(issues));
    expect(await top(traffic)).toBeLessThan(await top(incident));
    await page.setViewportSize({ width: 375, height: 768 });
    expect(await top(incident)).toBeLessThan(await top(issues));
    expect(await top(issues)).toBeLessThan(await top(traffic));
  });

  test("dashboard links select the incident and service report", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByRole("link", { name: /Checkout API · Elevated failure rate/ }).click();
    await expect(page.locator("article#inc details")).toHaveAttribute("open", "");
    await page.goBack();
    await page.getByRole("link", { name: "Checkout API", exact: true }).click();
    await expect(page).toHaveURL(/reports\?service_id=s$/);
    await expect(page.getByLabel("Service", { exact: true })).toHaveValue("s");
    await page.getByRole("button", { name: "Latency", exact: true }).click();
    await expect(page.getByText(/Dashed line at 95% target/)).toBeVisible();
  });

  test("a new workspace guides the owner to service setup", async ({
    page,
  }) => {
    await page.route("**/dashboard/overview**", (r) =>
      r.fulfill({
        json: {
          services: [],
          current: { requests: 0, failures: 0 },
          incidents: [], issues: [], incident_count: 0, evaluated_at: null,
        },
      }),
    );
    await page.goto("/dashboard");
    await expect(
      page.getByRole("link", { name: "Set up services" }),
    ).toHaveAttribute("href", "/settings");
    await expect(page.getByText(service.name)).toHaveCount(0);
  });
  test("unavailable dashboard data shows a retry prompt without invented metrics", async ({
    page,
  }) => {
    await page.route("**/dashboard/overview**", (r) =>
      r.fulfill({ status: 503, json: {} }),
    );
    await page.goto("/dashboard");
    await expect(page.getByRole("alert")).toContainText("Refresh to retry");
    await expect(page.getByText("Service objectives")).toHaveCount(0);
  });
  test("a long service list from the API supports keyboard scrolling", async ({
    page,
  }) => {
    const services = Array.from({ length: 12 }, (_, i) => ({
      ...service,
      service_id: String(i),
      name: "Service " + i,
    }));
    await page.route("**/dashboard/overview**", (r) =>
      r.fulfill({
        json: {
          services,
          current: service.current,
          incidents: [], issues: [], incident_count: 0, evaluated_at: null,
        },
      }),
    );
    await page.goto("/dashboard");
    const list = page.getByRole("region", { name: "Service performance" });
    await list.focus();
    await page.keyboard.press("End");
    await expect
      .poll(() => list.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
  });
});

test.describe("event cursor navigation", () => {
  test.use({ signedIn: true });
  test("paging follows the server cursor and filters reset it", async ({
    page,
  }) => {
    await page.route("**/api/v1/events?**", (route) => {
      const params = new URL(route.request().url()).searchParams;
      const first = params.get("cursor") === "start";
      return route.fulfill({
        json: {
          items: [
            {
              id: "1",
              level: "error",
              service_id: "s",
              message: first ? "Latest event" : "Earlier event",
              created_at: new Date().toISOString(),
            },
          ],
          next_cursor: first ? "older" : null,
        },
      });
    });
    await page.goto("/events");
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("Earlier event")).toBeVisible();
    await page.getByRole("button", { name: "Previous" }).click();
    await expect(page.getByText("Latest event")).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("Earlier event")).toBeVisible();
    await page.getByLabel("Severity").selectOption({ index: 1 });
    await expect(page.getByText("Latest event")).toBeVisible();
  });
});

test.describe("historical investigation", () => {
  test.use({ signedIn: true });
  test("switches from ranked issues to incident history and recorded fixes", async ({ page }) => {
    const queries: string[] = [];
    await page.route("**/events/reports/history", route => {
      const body = route.request().postDataJSON();
      queries.push(body.intent);
      const item = { id: "a", title: "Pool timeout", service: "Checkout", service_id: "s",
        status: "resolved", occurrences: 5 };
      if (body.intent === "fixes") return route.fulfill({ json: {
        ...body, mode: "recorded", items: [{ ...item, note: "Released connections.",
          root_cause: "Connection leak", created_at: "2025-02-01T12:00:00Z" }],
      } });
      return route.fulfill({ json: {
        ...body, events: 5, requests: 0, failures: 0, latency_percent: null, success_percent: null,
        issue_count: 1, occurrences: 5, issues: [item], opened: 1, recovered: 0, daily: [],
        incidents: [{ id: "inc", service: "Billing", objective: "latency", severity: "warning",
          opened_at: body.start, resolved_at: null }],
      } });
    });
    await page.goto("/reports?view=history");
    await expect(page.getByText("Historical overview")).toBeVisible();
    await page.getByRole("button", { name: "Most frequent issues" }).click();
    await expect(page.getByRole("heading", { name: "Recurring issues" })).toBeVisible();
    await expect(page.getByText("Share of issue occurrences")).toBeVisible();
    await expect(page.getByText("Recent incident transitions")).toHaveCount(0);
    await page.getByRole("button", { name: "Incidents last month" }).click();
    await expect(page.getByRole("link", { name: /Billing/ })).toHaveAttribute("href", /incident_id=inc#inc/);
    await expect(page.getByText("Share of issue occurrences")).toHaveCount(0);
    await page.getByRole("button", { name: "Previous fixes" }).click();
    await expect(page.getByText("Released connections.")).toBeVisible();
    await page.getByText("Root cause").click();
    await expect(page.getByText("Connection leak")).toBeVisible();
    expect(queries).toEqual(["overview", "issues", "incidents", "fixes"]);
  });

  test("updates the date range and results for a summary, then a fix lookup", async ({ page }) => {
    const requests: Record<string, unknown>[] = [];
    await page.route("**/events/reports/history", (route) => {
      const body = route.request().postDataJSON();
      requests.push(body);
      if (body.intent === "search") return route.fulfill({
        json: { ...body, mode: "keywords", items: [{
          id: "a", title: "Gateway timeout", service: "Checkout API", service_id: "s",
          status: "resolved", note: "Restored gateway capacity.", created_at: "2025-01-02T12:00:00Z",
        }] },
      });
      return route.fulfill({ json: {
        ...body, events: 13, requests: 10, failures: 1, success_percent: 90,
        latency_percent: 90, opened: 1, recovered: 1, issue_count: 0, occurrences: 0,
        issues: [], summary: null, daily: [{ day: body.start, requests: 10, failures: 1, fast: 9 }],
        incidents: [{ id: "inc", service: "Checkout API", objective: "success", severity: "critical",
          opened_at: "2025-01-01T00:00:00Z", resolved_at: "2025-01-02T00:00:00Z" }],
      } });
    });
    await page.goto("/reports?view=history");
    await expect(page.getByText("Historical overview")).toBeVisible();
    const field = page.getByLabel("Ask about reliability");
    await field.fill("Summarize Checkout reliability during the first week of January 2025");
    await field.press("Enter");
    await expect(page.getByText("Reliability summary", { exact: true })).toBeVisible();
    await expect(page.getByText("2025-01-01 – 2025-01-07 UTC")).toBeVisible();
    expect(requests.at(-1)).toEqual({ intent: "summary", start: "2025-01-01", end: "2025-01-07", service_id: "s" });
    await expect(page.getByText("Request trends · Daily")).toBeVisible();
    await field.fill("Gateway timeout");
    await field.press("Enter");
    await expect(page.getByText(/Restored gateway capacity/)).toBeVisible();
    await expect(page.getByText("Request trends · Daily")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Gateway timeout/ })).toHaveAttribute("href", "/issues?id=a&service_id=s");
    await field.fill("Summarize the last 10 years");
    await field.press("Enter");
    await expect(page.getByRole("alert")).toContainText("one year");
    expect(requests).toHaveLength(3);
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await expect(page.getByText("Historical overview")).toBeVisible();
    await page.getByRole("button", { name: /UTC$/ }).click();
    await page.getByRole("button", { name: "Last 7 days" }).click();
    await expect(page.getByText("Historical overview")).toBeVisible();
    await page.setViewportSize({ width: 375, height: 850 });
    expect(await page.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  });
});

test("unknown pages offer public navigation", async ({ page }) => {
  await page.goto("/missing-page");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByText("Error 404")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  await page.getByRole("link", { name: "Back to home" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test.describe("session recovery", () => {
  test.use({ signedIn: true });
  test("retries the session check without reloading or losing filters", async ({ page }) => {
    await page.route("**/auth/me", (route) => route.fulfill({ status: 503, json: {} }));
    await page.goto("/reports?service_id=s");
    await expect(page.getByRole("alert")).toContainText("verify your session");
    await expect(page.getByRole("heading", { name: "Reliability reports" })).toHaveCount(0);
    await page.unroute("**/auth/me");
    const navigations: string[] = [];
    page.on("framenavigated", (frame) => navigations.push(frame.url()));
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("heading", { name: "Reliability reports" })).toBeVisible();
    await expect(page.getByLabel("Service", { exact: true })).toHaveValue("s");
    expect(navigations).toEqual([]);
  });
});

test.describe("workspace recovery", () => {
  test.use({ signedIn: true });
  test("retries settings in place and keeps account navigation available", async ({ page }) => {
    await page.route("**/api/v1/workspace", (route) => route.fulfill({ status: 503, json: {} }));
    await page.goto("/settings");
    await expect(page.getByRole("alert")).toContainText("load workspace settings");
    await expect(page.getByRole("button", { name: "My account" })).toBeEnabled();
    await page.unroute("**/api/v1/workspace");
    const navigations: string[] = [];
    page.on("framenavigated", (frame) => navigations.push(frame.url()));
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("button", { name: "Edit Olivia Lee" })).toBeVisible();
    expect(navigations).toEqual([]);
  });
});

test.describe("notification bell", () => {
  test.use({ signedIn: true });
  test("reconnects after a stream outage and catches up through polling", async ({ page }) => {
    await page.clock.install();
    let attempts = 0;
    let unread = 1;
    await page.route("**/api/v1/notifications/stream", route => {
      attempts++;
      return route.fulfill({ status: 503 });
    });
    await page.route("**/api/v1/notifications", route =>
      route.fulfill({ json: { items: [], unread_count: unread } }),
    );
    await page.goto("/dashboard");
    const bell = page.getByRole("button", { name: /^Notifications/ });
    await expect(bell).toHaveAccessibleName("Notifications, 1 unread");
    await expect.poll(() => attempts).toBeGreaterThan(0);
    const initial = attempts;
    unread = 2;
    await page.clock.fastForward(5100);
    await expect.poll(() => attempts).toBeGreaterThan(initial);
    await expect(bell).toHaveAccessibleName("Notifications, 1 unread");
    await page.clock.fastForward(30000);
    await expect(bell).toHaveAccessibleName("Notifications, 2 unread");
  });

  test("receives live updates and preserves unread state across reloads", async ({ page }) => {
    const items = [
      { id: "n2", kind: "recovery", message: "Checkout recovered", created_at: "2026-02-03T02:00:00Z" },
      { id: "n1", kind: "degradation", message: "Search is slow", created_at: "2026-02-03T01:00:00Z" },
    ];
    const read = new Set<string>();
    await page.route("**/api/v1/notifications", (route) => route.fulfill({ json: {
      items: items.map(item => ({ ...item, read_at: read.has(item.id) ? item.created_at : null })),
      unread_count: items.length - read.size,
    } }));
    await page.route("**/api/v1/notifications/n2/read", (route) => {
      read.add("n2");
      return route.fulfill({ json: { updated: 1 } });
    });
    await page.route("**/api/v1/notifications/read-all", (route) => {
      items.forEach(item => read.add(item.id));
      return route.fulfill({ json: { updated: 2 } });
    });
    let sendSignal!: () => void;
    const signal = new Promise<void>((resolve) => { sendSignal = resolve; });
    await page.route("**/api/v1/notifications/stream", async (route) => {
      await signal;
      await route.fulfill({ contentType: "text/event-stream", body: "data: changed\n\n" });
    });
    await page.goto("/dashboard");
    const bell = page.getByRole("button", { name: /^Notifications/ });
    const popup = page.getByRole("dialog", { name: "Recent notifications" });
    await expect(bell).toHaveAccessibleName("Notifications, 2 unread");
    await bell.click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(popup.getByText("Checkout recovered")).toBeVisible();
    await expect(popup.getByText("Search is slow")).toBeVisible();
    await expect(bell).toHaveAccessibleName("Notifications, 2 unread");
    const entry = popup.getByRole("button", { name: /Checkout recovered/ });
    await expect(popup.getByRole("link", { name: "View incidents: Checkout recovered" })).toBeVisible();
    await entry.click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(bell).toHaveAccessibleName("Notifications, 1 unread");
    await bell.click();
    await expect(popup).toBeHidden();
    items.unshift({ ...items[0], id: "n3", kind: "regression", message: "Timeout returned" });
    sendSignal();
    await expect(bell).toHaveAccessibleName("Notifications, 2 unread");
    await page.reload();
    await expect(bell).toHaveAccessibleName("Notifications, 2 unread");
    await page.setViewportSize({ width: 375, height: 700 });
    await bell.press("Enter");
    await expect(popup.getByText("Timeout returned")).toBeInViewport();
    await expect(popup).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(popup).toBeHidden();
    await expect(bell).toBeFocused();
    await bell.click();
    await popup.getByText("Mark all as read").click();
    await expect(bell).toHaveAccessibleName("Notifications");
    await popup.getByRole("link", { name: "View issues" }).click();
    await expect(page).toHaveURL(/\/issues$/);
    await expect(popup).toBeHidden();
  });
});

test.describe("reliability charts", () => {
  test.use({ signedIn: true });
  test("changes series and inspects intervals without another report request", async ({ page }) => {
    let requests = 0;
    page.on("request", request => {
      if (new URL(request.url()).pathname.endsWith("/events/reports")) requests++;
    });
    await page.goto("/reports");
    await page.getByRole("button", { name: "Errors", exact: true }).click();
    const chart = page.getByRole("slider", { name: "Error and fatal events time interval" });
    await chart.press("Home");
    await expect(chart).toHaveAttribute("aria-valuetext", /· 2$/);
    await chart.press("ArrowRight");
    await expect(chart).toHaveAttribute("aria-valuetext", /· 3$/);
    await page.getByRole("button", { name: "Failures", exact: true }).click();
    await expect(page.getByRole("slider", { name: /HTTP 5xx responses/ })).toBeVisible();
    expect(requests).toBe(1);
  });
});

test.describe("selected issue assessment", () => {
  test.use({ signedIn: true });
  test("loads 25 resolution entries five at a time in a bounded timeline", async ({ page }) => {
    const first_seen_at = "2026-01-01T00:00:00Z";
    const entries = Array.from({ length: 25 }, (_, i) => ({
      version: 25 - i, action: i % 2 ? "reopen" : "resolve", created_at: first_seen_at,
      actor: "Admin", note: i < 5 ? null : `Entry ${25 - i}`,
    }));
    await page.route("**/issues/*/activity*", route => {
      const before = Number(new URL(route.request().url()).searchParams.get("before") ?? 26);
      const remaining = entries.filter(entry => entry.version < before);
      return route.fulfill({ json: {
        first_seen_at, status: "resolved", version: 25, can_manage: true,
        items: remaining.slice(0, 5), has_more: remaining.length > 5,
      } });
    });
    await page.goto("/issues");
    const timeline = page.getByRole("list", { name: "Resolution timeline" });
    const older = page.getByRole("button", { name: "Load earlier activity" });
    // Five short entries fit without scrolling, so the second batch loads automatically.
    for (let count = 10; count <= 25; count += 5) {
      await expect(timeline.locator("p")).toHaveCount(count - 5);
      await expect(timeline.locator("p").last()).toHaveText(`Entry ${26 - count}`);
      if (count < 25) {
        const position = await timeline.evaluate(el => {
          el.scrollTop = el.scrollHeight;
          return el.scrollTop;
        });
        await expect(timeline.locator("p")).toHaveCount(count);
        expect(await timeline.evaluate(el => el.scrollTop)).toBe(position);
      }
    }
    await expect(older).toHaveCount(0);
    await expect(timeline.getByText("First occurrence")).toBeVisible();
    await expect(timeline).toHaveCSS("overflow-y", "auto");
    expect(await timeline.evaluate(el => el.clientHeight <= 320 && el.scrollHeight > el.clientHeight)).toBe(true);
    await expect(page.getByRole("button", { name: "Reopen issue" })).toBeVisible();
  });

  test("groups the five sections and keeps technical evidence optional", async ({ page }) => {
    let searches = 0;
    await page.route("**/issues/*/related-fixes", route => {
      searches++;
      return route.fulfill({ json: { ready: true, items: [] } });
    });
    await page.goto("/issues");
    const assessment = page.getByRole("region", { name: "Issue assessment" });
    await expect(assessment.locator("dt")).toHaveText([
      "Scenario", "Observed behavior", "Possible root cause", "Potential impact", "Recommendations",
    ]);
    await expect(assessment.getByRole("listitem")).toHaveCount(1);
    const technical = page.getByText("Technical details", { exact: true });
    const history = page.getByRole("heading", { name: "Resolution history" });
    await expect(history).toBeVisible();
    const top = (el: typeof history) => el.evaluate(node => node.getBoundingClientRect().top);
    expect(await top(assessment)).toBeLessThan(await top(technical));
    expect(await top(technical)).toBeLessThan(await top(history));
    const fixes = page.getByRole("button", { name: "Find similar fixes" });
    expect(await top(page.getByRole("button", { name: "Download PDF" }))).toBeLessThan(await top(fixes));
    expect(await top(fixes)).toBeLessThan(await top(assessment));
    await expect(page.getByText("Compare prior resolution notes from this service.")).toBeVisible();
    expect(searches).toBe(0);
    await fixes.click();
    await expect(page.getByText("No similar issues with recorded fixes found.")).toBeVisible();
    expect(searches).toBe(1);
    const trace = page.getByText("No trace ID was recorded.", { exact: false });
    await expect(trace).toBeHidden();
    await technical.click();
    await expect(trace).toBeVisible();
  });
});
