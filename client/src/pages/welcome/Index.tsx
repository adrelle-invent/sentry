import { useState } from "react";
import {
  ArrowRight,
  ChartNoAxesCombined,
  Target,
  Database,
  Layers,
  Gauge,
} from "lucide-react";
import { Link } from "react-router-dom";
import { routes } from "@/routes/manifest";
import Footer from "./Footer";
import PublicShell from "@/components/PublicShell";
import IncidentPreview from "./IncidentPreview";

const links = [
  ["Architecture", "#workflow"],
  ["Validation", "#validation"],
  ["SLO calculator", "#calculator"],
];

const steps = [
  { icon: Layers, title: "Accept traffic", text: "FastAPI validates each batch and queues it in Redis Streams. A 202 response means queued. Losing Redis before the worker commits can lose accepted events." },
  { icon: Database, title: "Keep the evidence", text: "Workers count routine requests by minute in PostgreSQL. Errors and slow requests keep their event details for investigation. Idempotency keys prevent retries from inflating totals." },
  { icon: Gauge, title: "Evaluate the SLO", text: "The evaluator checks short and long windows together. When both cross the threshold, it opens an incident. Related issues connect failed requests to traces and past fixes." },
];

function Calculator() {
  const [volume, setVolume] = useState("1000000");
  const [success, setSuccess] = useState(9990);
  const [latency, setLatency] = useState(9500);
  const requests = Number(volume);
  const valid =
    /^\d+$/.test(volume) && Number.isSafeInteger(requests) && requests > 0;
  const budgets = [
    {
      name: "Request success",
      icon: Target,
      targets: [9900, 9990, 9999],
      value: success,
      select: setSuccess,
      unit: "server failure",
    },
    {
      name: "Latency within 500 ms",
      icon: ChartNoAxesCombined,
      targets: [9000, 9500, 9900],
      value: latency,
      select: setLatency,
      unit: "request",
    },
  ];
  return (
    <section
      id="calculator"
      className="scroll-mt-5 mx-auto w-full max-w-7xl px-4 py-14 sm:px-8 sm:py-20"
    >
      <div className="card shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-5 p-5 sm:p-7 border-b">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold tracking-tight">
              What does your SLO allow?
            </h2>
            <p className="text-sm text-neutral-foreground">
              Enter your 30-day request volume and choose a target for each
              objective.
            </p>
          </div>
          <div className="form-group w-full sm:w-60">
            <label htmlFor="volume" className="form-label">
              Eligible requests
            </label>
            <input
              className="form-input"
              id="volume"
              inputMode="numeric"
              value={volume}
              onChange={(event) => setVolume(event.target.value.trim())}
              placeholder="Enter request count"
              aria-invalid={!!volume && !valid}
              aria-describedby={volume && !valid ? "volume-error" : undefined}
            />
            {volume && !valid && (
              <p id="volume-error" role="alert" className="form-error">
                Enter a positive whole number up to{" "}
                {Number.MAX_SAFE_INTEGER.toLocaleString()}.
              </p>
            )}
          </div>
        </div>
        <div className="grid md:grid-cols-2 divide-y md:divide-y-0 md:divide-x bg-background">
          {budgets.map(({ name, icon: Icon, targets, value, select, unit }) => {
            const allowed = valid
              ? (BigInt(requests) * BigInt(10000 - value)) / 10000n
              : null;
            return (
              <div key={name} className="p-5 sm:p-7 space-y-4">
                <h3 className="flex items-center gap-2 font-semibold">
                  <Icon size={18} className="text-primary" />
                  {name}
                </h3>
                <div
                  className="segmented-switcher"
                  role="group"
                  aria-label={name}
                >
                  {targets.map((target) => (
                    <button
                      key={target}
                      aria-pressed={value === target}
                      onClick={() => select(target)}
                      className={`segmented-tab ${value === target ? "active" : ""}`}
                    >
                      {target / 100}%
                    </button>
                  ))}
                </div>
                <p role="status" className="text-sm text-neutral-foreground">
                  <strong className="text-2xl text-foreground tabular-nums mr-1">
                    {allowed?.toLocaleString() ?? "—"}
                  </strong>{" "}
                  {unit}
                  {allowed === 1n ? "" : "s"}
                  {unit === "request" && " over 500 ms"} allowed
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export default function Welcome() {
  const signedIn = !!sessionStorage.getItem("access_token");
  const destination = signedIn ? routes.dashboard.path : routes.login.path;
  return (
    <PublicShell
      footer={<Footer />}
      navigation={
        <>
          {links.map(([label, href]) => (
            <a
              key={href}
              href={href}
              className="hidden md:inline text-sm text-neutral-foreground hover:text-primary"
            >
              {label}
            </a>
          ))}
          <Link to={destination} className="button button-primary">
            {signedIn ? "Dashboard" : "Sign in"}
            <ArrowRight size={15} />
          </Link>
        </>
      }
    >
      <div className="border-b bg-linear-to-br from-card via-background to-primary/5">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-12 sm:px-8 sm:py-16 lg:grid-cols-[0.9fr_1.1fr] lg:gap-14 lg:py-20">
          <div>
            <p className="flex items-center gap-3 text-xs font-semibold uppercase tracking-widest text-primary">
              <span className="h-px w-8 bg-primary" /> Reliability engineering
            </p>
            <h1 className="mt-5 text-[clamp(2.6rem,5vw,4.5rem)] font-semibold leading-[1.04] tracking-tighter">
              When does a spike become <span className="text-primary">an incident?</span>
            </h1>
            <p className="mt-6 max-w-lg text-lg leading-7 text-neutral-foreground">
              AD. Sentry tracks request success and latency against service level objectives (SLOs). Explore how a spike in checkout failures triggers an alert and how the system detects recovery.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <a href="#workflow" className="button button-outline button-lg">Explore architecture <ArrowRight size={16} /></a>
              <a href="#calculator" className="button text-secondary-foreground button-link button-lg">
                Calculate your budget
              </a>
            </div>
          </div>
          <IncidentPreview />
        </div>
      </div>
      <section id="workflow" className="mx-auto w-full max-w-7xl px-4 py-14 sm:px-8 sm:py-20">
        <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Inside the telemetry pipeline</h2>
        <ol className="mt-9 grid gap-7 md:grid-cols-3">
          {steps.map(({ icon: Icon, title, text }, i) => (
            <li key={title} className="border-t pt-5">
              <div className="flex items-center justify-between text-primary">
                <Icon size={22} /><span className="font-mono text-xs">0{i + 1}</span>
              </div>
              <h3 className="mt-4 text-lg font-semibold">{title}</h3>
              <p className="mt-2 text-sm leading-6 text-neutral-foreground">{text}</p>
            </li>
          ))}
        </ol>
      </section>
      <section id="validation" className="border-y bg-card">
        <div className="mx-auto grid max-w-7xl items-center gap-8 px-4 py-12 sm:px-8 lg:grid-cols-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-primary">Integration test · Redis + PostgreSQL</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight">What happens when a batch retries?</h2>
            <p className="mt-3 text-sm leading-6 text-neutral-foreground">
              The worker test sends ten batches of 100 events, then repeats the first batch. Each failure counts once, and all 1,000 occurrences share one issue.
            </p>
            <code className="mt-4 inline-block rounded-md bg-muted px-3 py-2 text-xs">bash infra/test-workers.sh</code>
          </div>
          <dl className="grid grid-cols-2 gap-5 sm:grid-cols-4">
            {[["Accepted", "1,100"], ["Duplicates", "100"], ["Stored", "1,000"], ["Issues", "1"]].map(([name, count]) => (
              <div key={name} className="flex flex-col-reverse gap-1 border-l pl-4">
                <dt className="text-sm text-neutral-foreground">{name}</dt>
                <dd className="text-3xl font-semibold tracking-tight tabular-nums">{count}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      <Calculator />
    </PublicShell>
  );
}
