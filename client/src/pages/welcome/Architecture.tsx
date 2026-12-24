import { useState } from "react";
import {
  ArrowRight, Bell, Boxes, Bug, Cpu, Database, Gauge, Layers, Monitor,
  Radio, Server, type LucideIcon,
} from "lucide-react";

type Stage = [icon: LucideIcon, name: string, description: string];

const ingestion: Stage[] = [
  [Server, "FastAPI", "Validate the batch"],
  [Layers, "Redis Streams", "Queue events"],
  [Cpu, "Event consumer", "Deduplicate retries"],
];

const paths: { label: string; stages: Stage[]; title: string; detail: string }[] = [
  {
    label: "Incidents",
    stages: [
      ...ingestion,
      [Database, "PostgreSQL", "1-minute time buckets"],
      [Gauge, "SLO evaluator", "Open an incident"],
    ],
    title: "When does checkout trigger an alert?",
    detail: "Workers count eligible requests, even when they discard routine success logs. The evaluator opens an incident when error budget burn crosses the threshold in both a short and a long window.",
  },
  {
    label: "Issues",
    stages: [
      ...ingestion,
      [Database, "PostgreSQL", "Retain error events"],
      [Bug, "Issue auditor", "Group recurring errors"],
    ],
    title: "How are recurring errors prioritized?",
    detail: "The auditor groups errors by service and fingerprint, then scores each issue by severity and occurrence count. Optional AI analysis suggests likely causes and next steps.",
  },
  {
    label: "Notifications",
    stages: [
      [Database, "PostgreSQL", "Store a delivery job"],
      [Boxes, "Outbox worker", "Write the inbox entry"],
      [Radio, "Redis Pub/Sub", "Signal a change"],
      [Bell, "FastAPI", "Stream the signal"],
      [Monitor, "Web browser", "Refresh the inbox"],
    ],
    title: "What if the browser disconnects?",
    detail: "Server-sent events tell the console when to refresh. PostgreSQL keeps the notifications and read state, so a visible tab can catch up on reconnect or during its next 30-second poll.",
  },
];

export default function Architecture() {
  const [selected, setSelected] = useState(0);
  const path = paths[selected];

  return (
    <section id="workflow" aria-labelledby="architecture-title" className="mx-auto w-full max-w-7xl px-4 py-14 sm:px-8 sm:py-20">
      <div className="flex flex-wrap items-center justify-between gap-5">
        <h2 id="architecture-title" className="text-3xl font-semibold tracking-tight sm:text-4xl">
          System architecture
        </h2>
        <div role="group" aria-label="Trace a workflow" className="segmented-switcher">
          {paths.map(({ label }, i) => (
            <button key={label} aria-pressed={selected === i} onClick={() => setSelected(i)}
              className={`segmented-tab ${selected === i ? "active" : ""}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-4 max-w-2xl leading-6 text-neutral-foreground">
        FastAPI returns HTTP 202 once Redis accepts a batch. Workers handle storage and analysis in the background. If Redis loses queued events before the database commit, the application must replay them.
      </p>
      <div aria-live="polite" className="mt-8 overflow-hidden rounded-xl border bg-card shadow-xs">
        <ol aria-label={path.label} className="grid gap-7 bg-[radial-gradient(var(--border)_1px,transparent_1px)] bg-size-[16px_16px] p-5 sm:p-8 lg:grid-cols-5 lg:gap-8 lg:py-12">
          {path.stages.map(([Icon, name, description], i) => (
            <li key={name} className={`relative flex items-center gap-4 rounded-lg border p-3 lg:flex-col lg:gap-3 lg:py-5 lg:text-center ${i === path.stages.length - 1 ? "border-primary/50 bg-card" : "bg-card"}`}>
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <Icon size={20} aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-semibold">{name}</p>
                <p className="mt-1 text-xs text-neutral-foreground">{description}</p>
              </div>
              {i < path.stages.length - 1 && (
                <ArrowRight size={18} aria-hidden="true" className="absolute left-1/2 top-full mt-1.5 -translate-x-1/2 rotate-90 text-primary lg:left-full lg:top-1/2 lg:mt-0 lg:ml-2 lg:translate-x-0 lg:-translate-y-1/2 lg:rotate-0" />
              )}
            </li>
          ))}
        </ol>
        <div className="grid gap-2 border-t p-5 sm:p-8 lg:grid-cols-[1fr_2fr] lg:gap-8">
          <h3 className="text-base font-semibold">{path.title}</h3>
          <p className="text-sm leading-6 text-neutral-foreground">{path.detail}</p>
        </div>
      </div>
    </section>
  );
}
