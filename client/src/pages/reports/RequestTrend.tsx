import { useState } from "react";
import TrendChart from "@/components/charts/TrendChart";
import TrafficCharts from "@/components/charts/TrafficCharts";
import type { Report, TrendPoint } from "@/lib/api";
import { modes, measurement, type Series } from "@/components/charts/trend";

type Point = Pick<TrendPoint, "timestamp" | "requests" | "failures" | "slow_requests">;

function Choices<T extends string>({ options, value, change }: {
  options: readonly T[];
  value: T;
  change: (mode: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map(name => (
        <button key={name} aria-pressed={value === name} onClick={() => change(name)}
          className={`button button-sm ${value === name ? "button-accent" : "button-ghost"}`}>
          {name}
        </button>
      ))}
    </div>
  );
}

export default function RequestTrend({ report }: { report: {
  trend: Point[];
  period: "daily" | "monthly";
} }) {
  const [mode, setMode] = useState<Series>("Requests");
  return (
    <TrendChart key={mode} title={"Request trends · " + (report.period === "monthly" ? "Monthly" : "Daily")}
      interval={report.period} utc percentage={mode === "Latency" || mode === "Success"}
      danger={mode === "Failures"}
      points={report.trend.map(p => ({ timestamp: p.timestamp, value: measurement(p, mode) }))}
      controls={<Choices options={modes} value={mode} change={setMode} />} />
  );
}

export function ReportCharts({ report }: { report: Report }) {
  const [mode, setMode] = useState<"Success" | "Latency">("Success");
  const [activity, setActivity] = useState<"Events" | "Errors">("Events");
  const { trend, objectives } = report;
  const interval = report.period === "24h" ? "hourly" : "daily";
  const errors = activity === "Errors";
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <TrafficCharts trend={trend} interval={interval} />
      <TrendChart key={activity} title={errors ? "Error and fatal events" : "Event volume"}
        interval={interval} danger={errors} empty="No events recorded in this period."
        points={trend.map(p => ({ timestamp: p.timestamp, value: errors ? p.error_count : p.total_count }))}
        controls={<Choices options={["Events", "Errors"]} value={activity} change={setActivity} />} />
      <TrendChart key={mode} title={mode === "Success" ? "Request success" : "Within " + objectives.latency_ms + " ms"}
        interval={interval} percentage target={mode === "Success" ? objectives.success_percent : objectives.latency_percent}
        points={trend.map(p => ({ timestamp: p.timestamp, value: measurement(p, mode) }))}
        controls={<Choices options={["Success", "Latency"]} value={mode} change={setMode} />} />
    </div>
  );
}
