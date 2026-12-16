import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { IssueHistory } from "@/lib/api";
import { StatusBadge, Timeline } from "./IssueActivity";

const history: IssueHistory = {
  can_manage: false,
  status: "open",
  version: 2,
  is_regression: true,
  has_more: false,
  undo_until: null,
  first_seen_at: "2026-01-01T00:00:00Z",
  items: [
    { version: 2, action: "regression", actor: null, note: null, created_at: "2026-01-03T00:00:00Z" },
    { version: 1, action: "resolve", actor: "Sam", note: "Fixed <pool>", created_at: "2026-01-02T00:00:00Z" },
  ],
};

test("renders regression and prior resolution notes for viewers", () => {
  const html = renderToStaticMarkup(<Timeline history={history} />);
  expect(html).toContain("System");
  expect(html).toContain("Sam");
  expect(html).toContain("Fixed &lt;pool&gt;");
  expect(html.indexOf("Regression detected")).toBeLessThan(html.indexOf("Resolved"));
  expect(html).toContain("First occurrence");
  expect(renderToStaticMarkup(<StatusBadge issue={history} />)).toContain("Open · Regression");
});

test("shows the first occurrence only on the oldest page", () => {
  const html = renderToStaticMarkup(<Timeline history={{ ...history, has_more: true }} />);
  expect(html).not.toContain("First occurrence");
});
