import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FixList } from "./RelatedFixes";

it("shows the dated fix and distinguishes a currently open issue", () => {
  const html = renderToStaticMarkup(<FixList items={[{
    id: "1", issue_number: 18, title: "Pool busy", status: "open",
    note: "Close idle connections", created_at: "2024-09-08T12:00:00Z",
    similarity: 0.957,
  }]} />);
  expect(html).toContain("Close idle connections");
  expect(html).toContain("Currently open");
  expect(html).toContain("2024-09-08");
  expect(html).toContain("0.96");
});
