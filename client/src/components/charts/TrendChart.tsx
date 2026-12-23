import { useState, type ReactNode } from "react";

type Props = {
  title: string;
  points: { timestamp: string; value: number | null }[];
  interval: "hourly" | "daily" | "monthly";
  utc?: boolean;
  percentage?: boolean;
  target?: number;
  danger?: boolean;
  controls?: ReactNode;
  empty?: string;
};

export default function TrendChart({
  title, points, interval, utc, percentage, target, danger, controls,
  empty = "No eligible requests recorded in this period.",
}: Props) {
  const [focus, setFocus] = useState<number>();
  const values = points.map(p => p.value);
  const observed = values.filter((v): v is number => v !== null);
  const low = percentage && !danger ? Math.max(0, 100 - 1.2 * (100 - Math.min(target ?? 99, ...observed))) : 0;
  const high = percentage && !danger ? 100 : Math.max(percentage ? 0.01 : 1, ...observed);
  const y = (v: number) => 100 * (high - v) / (high - low || 1);
  const x = (i: number) => 100 * (i + 0.5) / points.length;
  const extreme = percentage && !danger ? Math.min(...observed) : Math.max(...observed);
  const index = focus !== undefined && focus < points.length ? focus : values.indexOf(extreme);
  const active = points[index];
  const format = (value: number | null) => value === null ? "No data"
    : percentage ? value.toFixed(3) + "%" : value.toLocaleString();
  const time = (i: number) => new Date(points[i].timestamp).toLocaleString(undefined, {
    timeZone: utc ? "UTC" : undefined,
    ...(interval === "hourly" ? { hour: "2-digit", minute: "2-digit", hour12: false }
      : interval === "monthly" ? { month: "short", year: "2-digit" }
      : { month: "short", day: "numeric" }),
  });
  const tone = danger ? "text-danger" : "text-primary";
  // Break lines at missing samples. An empty interval has no compliance rate.
  const path = values.map((v, i) => v === null ? ""
    : (values[i - 1] == null ? "M" : "L") + x(i) + " " + y(v)).join(" ");
  return (
    <section className="card min-w-0 gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="card-title">{title}</h2>
        {controls}
      </div>
      {!active ? <p className="card-description py-4">{empty}</p> : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-neutral-foreground">
            <span className="capitalize">{interval}{utc && " UTC"}</span>
            <span className="tabular-nums">{time(index)} · <strong className="text-foreground">{format(active.value)}</strong></span>
          </div>
          <div className="flex gap-2 text-xs tabular-nums text-neutral-foreground">
            <div className="flex h-32 flex-col justify-between text-right">
              <span>{format(high)}</span><span>{format(low)}</span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="relative h-32 rounded-sm focus-within:ring-2 focus-within:ring-primary"
                onMouseLeave={() => setFocus(undefined)}>
                <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
                  {[0,25,50,75,100].map(n => <line key={n} x2="100" y1={n} y2={n}
                    stroke="currentColor" strokeOpacity=".2" vectorEffect="non-scaling-stroke" />)}
                  {target !== undefined && <line x2="100" y1={y(target)} y2={y(target)}
                    className="text-foreground" stroke="currentColor" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
                  {percentage && <path d={path} className={tone} stroke="currentColor" strokeWidth={2}
                    vectorEffect="non-scaling-stroke" fill="none" />}
                  {values.map((v,i) => {
                    if (v === null) return null;
                    const color = target !== undefined && v < target ? "text-danger" : tone;
                    if (percentage) return <ellipse key={i} cx={x(i)} cy={y(v)} rx={index === i ? 1 : 0.55}
                      ry={index === i ? 3 : 1.6} fill="currentColor" className={color} />;
                    const width = 78 / points.length;
                    return <rect key={i} x={x(i)-width/2} y={y(v)} width={width} height={100-y(v)}
                      rx={0.4} fill="currentColor" opacity={index === i ? 1 : 0.65} className={color} />;
                  })}
                </svg>
                <input type="range" min={0} max={points.length-1} value={index}
                  aria-label={title + " time interval"} aria-valuetext={time(index) + " · " + format(active.value)}
                  className="absolute inset-0 h-full w-full cursor-crosshair opacity-0"
                  onMouseMove={e => {
                    const box = e.currentTarget.getBoundingClientRect();
                    setFocus(Math.max(0, Math.min(points.length - 1, Math.floor((e.clientX - box.left) * points.length / box.width))));
                  }}
                  onChange={e => setFocus(e.currentTarget.valueAsNumber)} onBlur={() => setFocus(undefined)} />
              </div>
              <div className="mt-2 flex justify-between gap-1">
                {[0, Math.floor(points.length / 2), points.length - 1].filter((i,n,a) => a.indexOf(i) === n)
                  .map(i => <span key={i}>{time(i)}</span>)}
              </div>
            </div>
          </div>
          {target !== undefined && <p className="text-xs text-neutral-foreground">Dashed line at {target}% target</p>}
        </>
      )}
    </section>
  );
}
