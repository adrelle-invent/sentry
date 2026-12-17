import { useState } from "react";
import { ChartNoAxesColumn } from "lucide-react";
import type { TrendPoint } from "@/lib/api";

const series = {
  Errors: { color: "bg-danger", value: (p: TrendPoint) => p.error_count },
  Warnings: { color: "bg-warning", value: (p: TrendPoint) => p.warning_count },
  Fatal: { color: "bg-danger", value: (p: TrendPoint) => p.fatal_count ?? 0 },
  Volume: { color: "bg-primary", value: (p: TrendPoint) => p.total_count },
  "Error rate": {
    color: "bg-danger",
    value: (p: TrendPoint) =>
      p.total_count ? (100 * p.error_count) / p.total_count : null,
  },
};
type Series = keyof typeof series;

export default function EventTrend({
  points,
  hourly = true,
}: {
  points: TrendPoint[];
  hourly?: boolean;
}) {
  const [mode, setMode] = useState<Series>("Errors");
  const [focus, setFocus] = useState<number | null>(null);
  const values = points.map(series[mode].value);
  const peak = Math.max(0, ...values.map((v) => v ?? 0));
  const index =
    focus !== null && focus < points.length ? focus : values.indexOf(peak);
  const active = points[index];
  const time = (p: TrendPoint) =>
    new Date(p.timestamp).toLocaleString(
      undefined,
      hourly
        ? { hour: "2-digit", minute: "2-digit", hour12: false }
        : { month: "short", day: "numeric" },
    );
  const format = (v: number | null) =>
    v === null
      ? "No data"
      : mode === "Error rate"
        ? v.toFixed(2) + "%"
        : v.toLocaleString();
  return (
    <section className="card p-5 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ChartNoAxesColumn className="text-primary" size={18} />
          <h2 className="card-title">
            Event trends · {hourly ? "Hourly" : "Daily"}
          </h2>
        </div>
        <div className="flex flex-wrap gap-1">
          {(Object.keys(series) as Series[]).map((name) => (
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
      {points.some((p) => p.total_count > 0) ? (
        <>
          <div className="flex flex-wrap justify-between gap-2 text-xs text-neutral-foreground">
            <span>
              {mode === "Errors"
                ? "Errors include fatal events"
                : mode === "Error rate"
                  ? "Error and fatal logs divided by all logs"
                  : mode === "Volume"
                    ? "All stored events"
                    : "Events by severity"}
            </span>
            {active && (
              <span className="font-mono">
                {focus === null ? "Peak · " : ""}
                {time(active)} · {format(values[index])}
                {mode === "Volume"
                  ? " logs"
                  : mode === "Error rate"
                    ? ` (${active.error_count.toLocaleString()} of ${active.total_count.toLocaleString()} logs)`
                    : ` of ${active.total_count.toLocaleString()} logs`}
              </span>
            )}
          </div>
          <div className="flex gap-2">
            <div className="h-36 flex flex-col justify-between text-right text-xs text-neutral-foreground tabular-nums">
              <span>{format(peak)}</span>
              <span>0</span>
            </div>
            <div className="flex-1 min-w-0">
              <div
                className="relative h-36 flex gap-0.5 sm:gap-1 border-y border-border"
                onMouseLeave={() => setFocus(null)}
              >
                {[25, 50, 75].map((n) => (
                  <div
                    key={n}
                    className="absolute inset-x-0 border-t border-dashed border-border pointer-events-none"
                    style={{ top: n + "%" }}
                  />
                ))}
                {points.map((p, i) => {
                  const value = values[i];
                  const label = `${new Date(p.timestamp).toLocaleString()} · ${mode} · ${format(value)}`;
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
                        className={`block w-full rounded-t ${value ? series[mode].color : "bg-border"} ${index === i ? "opacity-100" : "opacity-65"}`}
                        style={{
                          height: value
                            ? Math.max(2, (100 * value) / peak) + "%"
                            : "2px",
                        }}
                      />
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-between gap-2 mt-2 text-xs text-neutral-foreground tabular-nums">
                {[
                  0,
                  Math.floor(points.length / 3),
                  Math.floor((2 * points.length) / 3),
                  points.length - 1,
                ].map((i) => (
                  <span key={i}>{time(points[i])}</span>
                ))}
              </div>
            </div>
          </div>
        </>
      ) : (
        <p className="card-well text-sm text-neutral-foreground">
          No logs recorded in this period.
        </p>
      )}
    </section>
  );
}
