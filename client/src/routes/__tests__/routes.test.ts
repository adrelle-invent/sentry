import { describe, expect, it } from "vitest";
import { routes } from "@/routes/manifest";

const ROUTE_MODULE_LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  "/": () => import("@/pages/welcome/Index"),
  "/dashboard": () => import("@/pages/dashboard/Index"),
  "/events": () => import("@/pages/logs/Index"),
  "/incidents": () => import("@/pages/incidents/Index"),
  "/issues": () => import("@/pages/issues/Index"),
  "/alerts": () => import("@/pages/alerts/Index"),
  "/reports": () => import("@/pages/reports/Index"),
  "/settings": () => import("@/pages/settings/Index"),
  "/login": () => import("@/pages/auth/Login"),
  "/signup": () => import("@/pages/auth/Signup"),
  "/verify-email": () => import("@/pages/auth/VerifyEmail"),
  "/forgot-password": () => import("@/pages/auth/ForgotPassword"),
  "/reset-password": () => import("@/pages/auth/ResetPassword"),
};

describe("Frontend routes", () => {
  it("maps every manifest path to a valid page component", async () => {
    const manifestPaths = new Set<string>(
      Object.values(routes).map((r) => r.path),
    );
    expect([...manifestPaths].sort()).toEqual(
      Object.keys(ROUTE_MODULE_LOADERS).sort(),
    );

    for (const [path, loader] of Object.entries(ROUTE_MODULE_LOADERS)) {
      const mod = await loader();
      expect(typeof mod.default, `Route ${path} should export a component`).toBe(
        "function",
      );
    }
  });
});
