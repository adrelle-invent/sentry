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
    expect(html.includes('href="/settings"')).toBe(role !== "member");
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
