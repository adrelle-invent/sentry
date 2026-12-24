import { useState } from "react";
import { Activity, CircleCheck, TriangleAlert } from "lucide-react";

// Earlier minutes each have 1,000 successes. Each stage averages 1,000 requests/min.
const traffic = [
  620, 880, 750, 1160, 970, 1340, 1060, 920, 1120, 1250, 930,
  780, 940, 1190, 1100, 990, 920, 1060, 1290, 820, 910,
  670, 810, 1040, 940, 1100, 1240, 1140, 980, 1080,
];
const failures = [0, 1, 0, 2, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0,
  110, 180, 260, 210, 240, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const stages = [
  { label: "Baseline", minutes: 16, state: "Healthy", detail: "Two requests failed in five minutes. The service is within its 0.1% failure allowance." },
  { label: "Breach", minutes: 21, state: "Critical", detail: "Both the 5-minute and 60-minute failure rates exceeded 1.44%. The evaluator opened a critical incident." },
  { label: "Recovery", minutes: 30, state: "Resolved", detail: "The short window cleared. Five consecutive healthy checks closed the incident, even with the spike still in the hourly view." },
];

export default function IncidentPreview() {
  const [selected, setSelected] = useState(1);
  const { minutes, state, detail } = stages[selected];
  const critical = state === "Critical";
  const Icon = critical ? TriangleAlert : CircleCheck;
  const sample = failures.slice(0, minutes);
  function rate(window: number) {
    const start = Math.max(0, minutes - window);
    const requests = traffic.slice(start, minutes).reduce((a, b) => a + b, 0)
      + Math.max(0, window - minutes) * 1000;
    const errors = sample.slice(start).reduce((a, b) => a + b, 0);
    return { requests, errors, percent: (100 * errors / requests).toFixed(2) + "%" };
  }
  const recent = rate(5);
  return (
    <section aria-label="Checkout incident walkthrough" className="min-w-0 rounded-xl border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Activity size={18} className="text-primary" /> Checkout API</h2>
        <span className="text-xs text-neutral-foreground">Simulated traffic · UTC</span>
      </div>
      <div className="space-y-5 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">99.9% success over 30 days</p>
          <div role="group" aria-label="Incident stage" className="segmented-switcher">
            {stages.map(({ label }, i) => (
              <button key={label} aria-pressed={selected === i} onClick={() => setSelected(i)}
                className={`segmented-tab ${selected === i ? "active" : ""}`}>{label}</button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 tabular-nums">
          {[
            ["5 min failures", recent.errors.toLocaleString("en-US")],
            ["5 min rate", recent.percent],
            ["60 min rate", rate(60).percent],
          ].map(([label, value]) => (
            <div key={label}>
              <p className="text-xs text-neutral-foreground">{label}</p>
              <p className="mt-1 text-xl font-semibold tracking-tight sm:text-3xl">{value}</p>
            </div>
          ))}
        </div>
        <figure>
          <figcaption className="mb-3 flex flex-wrap justify-between gap-1 text-xs text-neutral-foreground">
            <span>HTTP responses per minute</span>
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-sm bg-primary" /> Success
              <span className="ml-2 size-2 rounded-sm bg-danger" /> 5xx
            </span>
          </figcaption>
          <div className="flex h-32 items-end gap-1 border-b bg-muted/30" aria-hidden="true">
            {failures.map((count, i) => (
              <div key={i} style={{ height: i < minutes ? traffic[i] / 14 + "%" : "100%" }} className={`flex flex-1 flex-col overflow-hidden rounded-t-sm ${i >= minutes ? "bg-muted" : ""}`}>
                {i < minutes && <>
                  <span className="bg-danger" style={{ height: 100 * count / traffic[i] + "%" }} />
                  <span className="flex-1 bg-primary/80" />
                </>}
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-xs tabular-nums text-neutral-foreground">
            <span>14:00</span><span>14:10</span><span>14:20</span><span>14:30</span>
          </div>
          <p className="sr-only">{recent.errors} of {recent.requests} requests failed in the past five minutes.</p>
        </figure>
        <div aria-live="polite" className="border-t pt-4">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Icon size={16} className={critical ? "text-danger" : "text-primary"} />
            {state} · 14:{minutes} UTC
          </p>
          <p className="mt-1 min-h-15 text-sm leading-5 text-neutral-foreground">{detail}</p>
        </div>
      </div>
    </section>
  );
}
