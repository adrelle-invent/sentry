import { describe, expect, it } from "vitest";
import { routes } from "@/routes/manifest";

describe("Frontend route manifest", () => {
  it("exposes settings route for workspace management", () => {
    expect(routes.settings.path).toBe("/settings");
  });
});
