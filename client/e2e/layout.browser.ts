import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "./fixtures.ts";

const routes = [
  ["/", "Know which services", false, "Application reliability"],
  ["/login", "Sign in to console", false, "Sign in"],
  ["/missing-page", "Page not found", false],
  ["/missing-workspace-page", "Page not found", true],
  ["/forgot-password", "Forgot password?", false, "Forgot password"],
  ["/reset-password#token=test", "Reset password", false],
  ["/verify-email#token=test", "Verify email", false],
  ["/dashboard", "Dashboard", true],
  ["/reports", "Reliability reports", true],
  ["/events", "Events", true],
  ["/incidents", "Incidents", true],
  ["/alerts", "Alerts", true],
  ["/issues", "Issues", true],
  ["/settings", "Settings", true],
] as const;
for (const [url, heading, signedIn, title = heading] of routes) {
  test.describe(url, () => {
    test.use({ signedIn });
    for (const colorScheme of ["light", "dark"] as const) {
      test(colorScheme, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.goto(url);
        await expect(page.locator("h1")).toContainText(heading);
        await expect(page).toHaveTitle(title + " · AD. Sentry");
        await expect(page.locator("html")).toHaveCSS(
          "color-scheme",
          colorScheme,
        );
        await page.waitForLoadState("networkidle");
        await expect(page.getByRole("alert")).toHaveCount(0);
        for (const width of [1366, 768, 375]) {
          await page.setViewportSize({ width, height: 850 });
          const home = page
            .getByRole("link", { name: "AD. Sentry home" })
            .first();
          await expect(home).toBeVisible();
          await expect(home).toHaveAttribute("href", "/");
          await expect
            .poll(() =>
              home
                .locator("img")
                .evaluate((img) => (img as HTMLImageElement).naturalWidth),
            )
            .toBeGreaterThan(0);
          await expect(page.locator("main")).toHaveCount(1);
          await expect
            .poll(
              () =>
                page
                  .locator("body,main")
                  .evaluateAll((nodes) =>
                    nodes.map((el) => el.scrollWidth - el.clientWidth),
                  ),
              { message: String(width) },
            )
            .toEqual([0, 0]);
          if (width !== 768) {
            const { violations } = await new AxeBuilder({ page })
              .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
              .analyze();
            expect
              .soft(
                violations.map((v) => [
                  v.id,
                  v.nodes[0]?.target,
                  v.nodes[0]?.failureSummary,
                ]),
              )
              .toEqual([]);
          }
        }
      });
    }
  });
}
