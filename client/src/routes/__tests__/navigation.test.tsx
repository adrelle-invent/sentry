import Settings from "@/pages/settings/Index";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import Layout from "@/components/Layout";
import { SessionContext } from "@/lib/session";
import Welcome from "@/pages/welcome/Index";
import IssuesList from "@/pages/issues/Index";

afterEach(() => vi.unstubAllGlobals());

it.each(["member", "admin", "owner"] as const)(
  "renders workspace actions for a %s",
  (role) => {
    const user = {
      id: "u",
      email: "user@example.org",
      first_name: "Sam",
      last_name: "Lee",
      workspace_id: "w",
      role,
    };
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <SessionContext.Provider value={user}>
          <Layout />
        </SessionContext.Provider>
      </MemoryRouter>,
    );
    expect(html).toContain('href="/settings"');
    expect(html).toContain("Dashboard");
    expect(html).not.toContain("Switch to dark mode");
    expect(html).toMatch(/sidebar-footer.*aria-label="Sign out".*<\/aside>/s);
    const settings = renderToStaticMarkup(
      <SessionContext.Provider value={user}>
        <MemoryRouter>
          <Settings />
        </MemoryRouter>
      </SessionContext.Provider>,
    );
    expect(settings.includes("Settings view")).toBe(role !== "member");
    if (role === "member") {
      expect(settings).toContain("Switch to dark mode");
      expect(settings).toContain('name="current_password"');
      expect(settings).toContain('value="Sam"');
      expect(settings).not.toContain("Loading workspace");
    }
    expect(html).toContain('href="/incidents"');
    expect(html).toContain('aria-label="Sign out"');
  },
);

it.each([
  [null, "/login"],
  ["existing", "/dashboard"],
])("routes the landing page with token %s", (token, path) => {
  vi.stubGlobal("sessionStorage", { getItem: () => token });
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <Welcome />
    </MemoryRouter>,
  );
  expect(html).toContain('href="' + path + '"');
  expect(html).toContain('href="#workflow"');
  expect(html).toContain('id="preview"');
  expect(html).toContain("Sample data");
  expect(html).toContain("checkout-api");
  expect(html).toContain("search-api");
  expect(html).toContain("requests/sec on average");
  expect(html).toContain("1 billion checkout requests");
  expect(html).toContain("108.9%");
  expect(html).not.toContain('href="/reports"');
});

it("opens the issue filters from a dashboard link", () => {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/issues?id=abc&status=open"]}>
      <IssuesList />
    </MemoryRouter>,
  );
  expect(html).toContain('value="abc"');
  expect(html).toContain('aria-pressed="true">Open</button>');
});
