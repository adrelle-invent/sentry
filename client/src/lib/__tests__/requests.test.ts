import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { http } from "../http";

const services = [{ id: "s1", workspace_id: "w1", slug: "billing", environment: "production", status: "active" }];
afterEach(() => vi.restoreAllMocks());

describe("dashboard requests", () => {
  it("maps event filters and paginated responses", async () => {
    const request = vi.spyOn(http, "request").mockResolvedValue({ data: {
      items: [{ service_id: "s1", level: "fatal", message: "Timeout" }], next_cursor: "next",
    } });
    const logs = await api.getLogs("billing", "CRITICAL", services, "position");
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ params: { service_id: "s1", level: "fatal", cursor: "position" } }));
    expect(logs.next_cursor).toBe("next");
    expect(logs.data[0]).toMatchObject({ service: "billing", level: "CRITICAL", log_message: "Timeout" });
  });

  it("unwraps issue lists and exports the selected issue as a blob", async () => {
    const items = [{ id: "issue" }];
    vi.spyOn(http, "request").mockResolvedValue({ data: { items } });
    expect(await api.getAuditIssues()).toEqual(items);
    const data = new Blob(["%PDF-"]);
    const post = vi.spyOn(http, "post").mockResolvedValue({ data });
    const payload = { issue_ids: ["issue"] };
    expect(await api.exportAuditPdf(payload)).toBe(data);
    expect(post).toHaveBeenCalledWith("/audit/export/pdf", payload, expect.objectContaining({ responseType: "blob" }));
  });
});

it("loads a 30-day report by default and forwards a selected service and period", async () => {
  const request = vi.spyOn(http, "request").mockResolvedValue({ data: { services: [] } });
  await api.getReports();
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    url: "/events/reports", method: "GET", params: { period: "30d" },
  }));
  await api.getReports("7d", "s1");
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
    url: "/events/reports", params: { period: "7d", service_id: "s1" },
  }));
});

it("sends live sign-in credentials in the request body", async () => {
  const request = vi.spyOn(http, "request").mockResolvedValue({
    data: { access_token: "test-session" },
  });
  await expect(api.login("owner@example.org", "sample")).resolves.toEqual({
    access_token: "test-session",
  });
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    url: "/auth/login",
    method: "POST",
    data: { email: "owner@example.org", password: "sample" },
  }));
});

it("filters issues and sends the viewed version with each state change", async () => {
  const request = vi.spyOn(http, "request").mockResolvedValue({ data: { items: [] } });
  await api.getAuditIssues({ status: "resolved" });
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
    url: "/issues?status=resolved",
  }));
  await api.getIssueHistory("i1", 7);
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
    url: "/issues/i1/activity", params: { before: 7 },
  }));
  await api.changeIssue("i1", "resolve", 8, "Fix pool");
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
    url: "/issues/i1/activity", method: "POST",
    data: { action: "resolve", version: 8, note: "Fix pool" },
  }));
});
