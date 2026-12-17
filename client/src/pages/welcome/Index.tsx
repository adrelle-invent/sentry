import { useState } from "react";
import {
  ArrowRight,
  ChartNoAxesCombined,
  ChevronDown,
  Target,
  Activity,
} from "lucide-react";
import { Link } from "react-router-dom";
import { routes } from "@/routes/manifest";
import AppLogo from "@/components/AppLogo";
import PublicShell from "@/components/PublicShell";

const links = [
  ["SLO calculator", "#calculator"],
  ["How it works", "#workflow"],
];

const steps = [
  [
    "Send request events",
    "Report the service, HTTP status and duration when each request finishes. Include a trace ID to connect related errors.",
  ],
  [
    "Measure success and latency",
    "Compare eligible requests against each service’s objectives over a rolling 30-day window.",
  ],
  [
    "Follow the alert to recovery",
    "When failures burn through the budget too quickly, follow the incident timeline and inspect the errors behind it.",
  ],
];

function Calculator() {
  const [volume, setVolume] = useState("");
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
      className="scroll-mt-5 mx-auto max-w-5xl pb-14 sm:pb-20"
    >
      <div className="card shadow-lg overflow-hidden">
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
  const action = signedIn ? "Open dashboard" : "Sign in to console";
  return (
    <PublicShell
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
          <Link to={destination} className="button button-outline">
            {signedIn ? "Dashboard" : "Sign in"}
            <ArrowRight size={15} />
          </Link>
        </>
      }
    >
      <div className="px-4 sm:px-8 bg-linear-to-b from-card via-primary/5 to-background">
        <section className="mx-auto text-center pt-10 sm:pt-14 pb-9 sm:pb-12">
          <p className="inline-flex items-center gap-2 text-primary text-xs font-medium uppercase tracking-widest">
            <Activity size={16} /> Application reliability
          </p>
          <h1 className="mt-4 text-[clamp(2rem,9vw,4.25rem)] tracking-tighter font-semibold leading-[1.04]">
            Know which services
            <br />
            <span className="text-primary">meet their SLOs.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base sm:text-lg leading-7 text-neutral-foreground text-balance">
            Set service level objectives for request success and latency. See
            which services are falling behind and get alerted when failures
            consume your error budget too quickly.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link to={destination} className="button button-primary button-lg">
              {action}
              <ArrowRight size={16} />
            </Link>
            <a href="#calculator" className="button button-outline button-lg">
              Calculate your budget <ChevronDown size={16} />
            </a>
          </div>
        </section>
        <Calculator />
      </div>
      <section id="workflow" className="bg-card border-y px-4 sm:px-8">
        <div className="mx-auto max-w-6xl py-14 sm:py-20">
          <div>
            <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-balance">
              From request to recovery
            </h2>
            <ol className="mt-8 grid md:grid-cols-3 gap-6">
              {steps.map(([title, text], i) => (
                <li className="flex gap-4" key={title}>
                  <span className="grid place-items-center rounded-full bg-primary/10 text-primary text-sm font-semibold size-8 shrink-0">
                    {i + 1}
                  </span>
                  <div>
                    <h3 className="text-base font-semibold">{title}</h3>
                    <p className="mt-1 text-sm text-neutral-foreground leading-6">
                      {text}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>
      <footer className="w-full mx-auto max-w-6xl px-4 py-10 flex flex-wrap items-start justify-between gap-6 text-sm">
        <div className="space-y-2">
          <AppLogo />
          <p className="text-neutral-foreground">
            Need access? Contact your workspace administrator.
          </p>
        </div>
        <nav aria-label="Footer" className="flex gap-x-5 gap-y-3 flex-wrap">
          {links.map(([label, href]) => (
            <a key={href} href={href} className="hover:text-primary">
              {label}
            </a>
          ))}
          <Link className="font-medium text-primary" to={destination}>
            {action}
          </Link>
        </nav>
      </footer>
    </PublicShell>
  );
}
