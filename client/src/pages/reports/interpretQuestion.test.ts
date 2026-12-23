import { expect, it } from "vitest";
import { interpret } from "./interpretQuestion";

const report = {
  year: 2024, events: 13, requests: 0, failures: 0,
  success_percent: null, latency_percent: null,
  opened: 3, recovered: 2, issue_count: 1, occurrences: 13,
  issues: [{ id: "1", service: "Search", title: "Timeout", status: "resolved", occurrences: 13 }],
};

it("answers annual prompts from the scoped report and flags conflicting years", () => {
  expect(interpret("How many incidents opened in 2024?", report).answer).toContain("3 incidents opened");
  expect(interpret("Most frequent issues", report).answer).toContain("Timeout");
  expect(interpret("Summarize reliability", report).answer).toContain("13 occurrences");
  expect(interpret("How many incidents opened in 2023?", report).answer).toContain("Select");
});

it("keeps issue details in the search while removing the selected year", () => {
  expect(interpret("How did we fix gateway timeouts in 2024?", report).query)
    .toBe("How did we fix gateway timeouts");
});
