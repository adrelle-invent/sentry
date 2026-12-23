import { useState } from "react";
import { errorRate } from "./trend";
import type { TrendPoint } from "@/lib/api";
import TrendChart from "./TrendChart";

type Traffic = Pick<TrendPoint, "timestamp" | "requests" | "failures">;

export default function TrafficCharts({ trend, interval, dashboard }: {
  trend: Traffic[];
  interval: "hourly" | "daily";
  dashboard?: boolean;
}) {
  const [counts, setCounts] = useState(false);
  const suffix = dashboard ? " · 24h" : "";
  return (
    <>
      <TrendChart title={"Eligible requests" + suffix} interval={interval}
        points={trend.map(p => ({ timestamp: p.timestamp, value: p.requests }))} />
      <TrendChart title={(counts ? "HTTP 5xx responses" : "HTTP 5xx rate") + suffix} interval={interval} percentage={!counts} danger
        controls={!dashboard && <div className="flex gap-1">
          {["Rate", "Failures"].map((label, i) => (
            <button key={label} aria-pressed={counts === Boolean(i)} onClick={() => setCounts(Boolean(i))}
              className={`button button-sm ${counts === Boolean(i) ? "button-accent" : "button-ghost"}`}>{label}</button>
          ))}
        </div>}
        points={trend.map(p => ({ timestamp: p.timestamp, value: counts && p.requests ? p.failures : errorRate(p) }))} />
    </>
  );
}
