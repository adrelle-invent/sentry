import { expect, it } from "vitest";
import { compliance } from "@/lib/compliance";

it.each([
  [true, true, "On target"],
  [true, false, "Below target"],
  [false, true, "Below target"],
  [null, null, "No data"],
  [null, true, "No data"],
] as const)(
  "evaluates success %s and latency %s",
  (success_met, latency_met, expected) => {
    expect(compliance({ success_met, latency_met })).toBe(expected);
  },
);
