import { useState } from "react";
import { ChartNoAxesColumn } from "lucide-react";
import type { Report, TrendPoint } from "@/lib/api";
import { modes, measurement, type Series } from "./trend";

type Point = Pick<TrendPoint, "timestamp" | "requests" | "failures" | "slow_requests">;

export default function RequestTrend({ report }: { report: {
  trend: Point[];
  period: Report["period"] | "daily" | "monthly";
  objectives?: Report["objectives"];
} }) {
  const { trend: points, objectives } = report;
  const hourly = report.period === "24h";
  const [mode, setMode] = useState<Series>("Requests");
  const [focus, setFocus] = useState<number | null>(null);
  const percentage = mode === "Success" || mode === "Latency";
  const target = !objectives ? null : mode === "Success" ? objectives.success_percent
    : mode === "Latency" ? objectives.latency_percent : null;
  const values = points.map((point) => measurement(point, mode));
  const observed = values.filter((v): v is number => v !== null);
  const peak = percentage ? 100 : Math.max(0, ...observed);
  const floor = percentage ? Math.max(0, 100 - 1.2 * (100 - Math.min(target ?? 99, ...observed))) : 0;
  const position = (value: number) => 100 * (value - floor) / (peak - floor || 1);
  const index = focus !== null && focus < points.length ? focus
    : values.indexOf(percentage ? Math.min(...observed) : Math.max(...observed));
  const active = points[index];
  const time = (p: Point) =>
    new Date(p.timestamp).toLocaleString(
      undefined,
      report.period === "monthly" ? { month: "short", year: "2-digit", timeZone: "UTC" } : hourly
        ? { hour: "2-digit", minute: "2-digit", hour12: false }
        : { month: "short", day: "numeric", timeZone: objectives ? undefined : "UTC" },
    );
  const format = (v: number | null) =>
    v === null
      ? "No data"
      : percentage
        ? v.toFixed(3) + "%"
        : v.toLocaleString();
  return (
    <section className="card p-5 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ChartNoAxesColumn className="text-primary" size={18} />
          <h2 className="card-title">
            Request trends · {hourly ? "Hourly" : report.period === "monthly" ? "Monthly" : "Daily"}
          </h2>
        </div>
        <div className="flex flex-wrap gap-1">
          {modes.map((name) => (
            <button
              key={name}
              className={`button button-sm ${mode === name ? "button-accent" : "button-ghost"}`}
              aria-pressed={mode === name}
              onClick={() => setMode(name)}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      {points.some((p) => p.requests > 0) ? (
        <>
          <div className="flex flex-wrap justify-between gap-2 text-xs text-neutral-foreground">
            <span>
              {mode === "Requests" && "Eligible HTTP requests"}
              {mode === "Failures" && "HTTP 5xx responses"}
              {mode === "Success" && "Successful requests"}
              {mode === "Latency" && `Requests within ${objectives?.latency_ms ?? 500} ms`}
              {target !== null && ` · Dashed line at ${target}% target`}
            </span>
            {active && (
              <span className="font-mono" aria-live="polite">
                {time(active)} · {format(values[index])}
              </span>
            )}
          </div>
          <div className="flex gap-2">
            <div className="h-36 flex flex-col justify-between text-right text-xs text-neutral-foreground tabular-nums">
              <span>{format(peak)}</span>
              <span>{format(floor)}</span>
            </div>
            <div className="flex-1 min-w-0">
              <div
                className="relative h-36 flex gap-0.5 sm:gap-1 border-y border-border"
                onMouseLeave={() => setFocus(null)}
              >
                {[25, 50, 75].map((n) => (
                  <div
                    key={n}
                    className="absolute inset-x-0 border-t border-border pointer-events-none"
                    style={{ top: n + "%" }}
                  />
                ))}
                {target !== null && (
                  <div aria-hidden="true" className="absolute inset-x-0 z-10 border-t border-dashed border-foreground pointer-events-none"
                    style={{ bottom: position(target) + "%" }} />
                )}
                {points.map((p, i) => {
                  const value = values[i];
                  const label = `${objectives ? new Date(p.timestamp).toLocaleString() : time(p) + " UTC"} · ${mode} · ${format(value)}`;
                  return (
                    <button
                      key={p.timestamp}
                      aria-label={label}
                      title={label}
                      onMouseEnter={() => setFocus(i)}
                      onClick={() => setFocus(i)}
                      onFocus={() => setFocus(i)}
                      onBlur={() => setFocus(null)}
                      className="relative flex flex-1 items-end justify-center hover:bg-muted rounded-t"
                    >
                      <span
                        className={`block w-full rounded-t ${value == null ? "bg-transparent" : mode === "Failures" || (target !== null && value < target) ? "bg-danger" : "bg-primary"} ${index === i ? "opacity-100" : "opacity-65"}`}
                        style={{
                          height: value
                            ? Math.max(2, position(value)) + "%"
                            : "0",
                        }}
                      />
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-between gap-2 mt-2 text-xs text-neutral-foreground tabular-nums">
                {Array.from(new Set([
                  0,
                  Math.floor(points.length / 3),
                  Math.floor((2 * points.length) / 3),
                  points.length - 1,
                ])).map((i) => (
                  <span key={i}>{time(points[i])}</span>
                ))}
              </div>
            </div>
          </div>
        </>
      ) : (
        <p className="card-well text-sm text-neutral-foreground">
          No eligible requests recorded in this period.
        </p>
      )}
    </section>
  );
}
