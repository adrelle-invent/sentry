import { afterEach, expect, it, vi } from "vitest";
import { AxiosError, type AxiosResponse } from "axios";
import { api } from "../api";
import { http } from "../http";
import { canManage, sessionDeadline } from "../session";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("limits management to owners and administrators", () => {
  const user = { id: "member", workspace_id: "workspace", email: "a@example.org" };
  expect(canManage(null)).toBe(false);
  expect(canManage({ ...user, role: "member" })).toBe(false);
  expect(canManage({ ...user, role: "admin" })).toBe(true);
  expect(canManage({ ...user, role: "owner" })).toBe(true);
});

it("uses token expiry for the UI deadline and rejects malformed tokens", () => {
  expect(sessionDeadline("expired")).toBe(0);
  expect(sessionDeadline("header." + btoa('{"exp":1200}') + ".signature")).toBe(1200000);
});

it("posts a logged verification token in the body", async () => {
  const request = vi.spyOn(http, "request").mockResolvedValue({ data: { verified: true } });
  await api.verifyEmail("secret");
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    url: "/auth/verify-email", method: "POST", data: { token: "secret" },
  }));
});

it("expires the matching session on 401 and ignores stale failures", async () => {
  let token = "first";
  const removeItem = vi.fn();
  const dispatchEvent = vi.fn();
  vi.stubGlobal("window", { sessionStorage: { getItem: () => token, removeItem }, dispatchEvent });
  const reject = (next: string) => http.get("/auth/me", {
    adapter: async (config) => {
      token = next;
      throw new AxiosError("expired", "401", config, undefined, { status: 401 } as AxiosResponse);
    },
  });
  await expect(reject("second")).rejects.toMatchObject({ status: 401 });
  expect(removeItem).not.toHaveBeenCalled();
  await expect(reject("second")).rejects.toMatchObject({ status: 401 });
  expect(removeItem).toHaveBeenCalledWith("access_token");
  expect(dispatchEvent).toHaveBeenCalledTimes(1);
});
