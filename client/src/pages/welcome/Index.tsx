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
import { isDemoMode } from "@/lib/api";
import AppLogo from "@/components/AppLogo";
import PublicShell from "@/components/PublicShell";
import IncidentExample from "./IncidentExample";
import DashboardPreview from "./DashboardPreview";

const links = [
  ["Dashboard preview", "#preview"],
  ["Features", "#features"],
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

function Features() {
  const [target, setTarget] = useState(99.9);
  const allowed = Math.round((1_000_000_000 * (100 - target)) / 100);
  return (
    <section
      id="features"
      className="scroll-mt-4 mx-auto max-w-6xl py-14 sm:py-20"
    >
      <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-center">
        What does your SLO allow?
      </h2>
      <div className="mt-8 grid md:grid-cols-2 gap-5">
        <article className="card p-5 sm:p-7 gap-4">
          <Target className="text-primary" size={22} />
          <h3 className="text-xl font-semibold tracking-tight">
            Set a request success target
          </h3>
          <p className="text-sm leading-6 text-neutral-foreground">
            Try a different target to see how many failures fit within the error
            budget for 1 billion checkout requests.
          </p>
          <div className="mt-auto rounded-lg bg-background border p-4 space-y-4">
            <div
              className="segmented-switcher"
              role="group"
              aria-label="Sample success target"
            >
              {[99, 99.9, 99.99].map((value) => (
                <button
                  key={value}
                  aria-pressed={value === target}
                  onClick={() => setTarget(value)}
                  className={`segmented-tab ${value === target ? "active" : ""}`}
                >
                  {value}%
                </button>
              ))}
            </div>
            <p role="status" className="text-sm">
              <strong className="text-2xl tabular-nums mr-1">
                {allowed.toLocaleString()}
              </strong>{" "}
              failures allowed in 30 days
            </p>
          </div>
        </article>
        <article className="card p-5 sm:p-7 gap-4">
          <ChartNoAxesCombined className="text-primary" size={22} />
          <h3 className="text-xl font-semibold tracking-tight">
            Track response times separately
          </h3>
          <p className="text-sm leading-6 text-neutral-foreground">
            A successful request can still be slow. Choose the share of requests
            that should finish within 500 ms for each service.
          </p>
          <div className="mt-auto rounded-lg bg-background border p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
              Sample latency report{" "}
              <span className="text-xs text-neutral-foreground">
                95% target
              </span>
            </div>
            {[
              ["checkout-api", 98.1],
              ["search-api", 91.2],
            ].map(([name, value]) => (
              <div
                key={name}
                className="flex items-center gap-3 text-xs tabular-nums"
              >
                <span className="w-20">{name}</span>
                <div className="flex-1 h-2 relative rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full ${Number(value) >= 95 ? "bg-primary" : "bg-danger"}`}
                    style={{ width: value + "%" }}
                  />
                  <span className="absolute left-[95%] -top-1 h-4 border-l border-foreground" />
                </div>
                <span>{value}%</span>
              </div>
            ))}
          </div>
        </article>
      </div>
    </section>
  );
}

export default function Welcome() {
  const signedIn = !isDemoMode && !!sessionStorage.getItem("access_token");
  const destination =
    signedIn || isDemoMode ? routes.dashboard.path : routes.login.path;
  const action = signedIn
    ? "Open dashboard"
    : isDemoMode
      ? "Explore demo"
      : "Sign in to console";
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
            {signedIn ? "Dashboard" : isDemoMode ? "Demo" : "Sign in"}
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
            <a href="#preview" className="button button-outline button-lg">
              Explore preview <ChevronDown size={16} />
            </a>
          </div>
        </section>
        <DashboardPreview />
        <Features />
      </div>
      <section id="workflow" className="bg-card border-y px-4 sm:px-8">
        <div className="mx-auto max-w-6xl py-14 sm:py-20 grid gap-10 lg:grid-cols-2 lg:gap-16 items-center">
          <div>
            <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-balance">
              From request to recovery
            </h2>
            <ol className="mt-8 space-y-6">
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
            <p className="mt-6 text-sm text-neutral-foreground">
              Explore the checkout incident at each stage, then use annual
              reports to see how often issues returned.
            </p>
          </div>
          <IncidentExample />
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
