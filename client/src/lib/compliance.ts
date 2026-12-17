import type { Measurements } from "@/lib/api";

export function compliance({
  success_met,
  latency_met,
}: Pick<Measurements, "success_met" | "latency_met">) {
  if (success_met === false || latency_met === false) return "Below target";
  if (success_met && latency_met) return "On target";
  return "No data";
}
