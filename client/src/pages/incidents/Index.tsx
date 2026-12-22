import EmptyState from "@/components/EmptyState";
import { ArrowUpRight, Siren } from "lucide-react";
import { Link } from "react-router-dom";
import { routes } from "@/routes/manifest";
import Loading from "@/components/Loading";
import PageHeader from "@/components/PageHeader";
import { useEffect, useState } from "react";
import { api, type Incident, type IncidentPage } from "@/lib/api";

const percent = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const actions = { opened: "Opened", escalated: "Escalated to critical", resolved: "Resolved" };

function elapsed(start: string, end: number) {
  const minutes = Math.max(0, Math.floor((end - Date.parse(start)) / 60000));
  if (!minutes) return "<1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24
    ? `${hours}h ${minutes % 60}m`
    : `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export function Timeline({
  item, required, asOf, paused = false,
}: {
  item: Incident;
  required: number;
  asOf: number;
  paused?: boolean;
}) {
  const search = "?" + new URLSearchParams({ service_id: item.service_id });
  const latency = item.objective === "latency";
  const opening = item.timeline.find((event) => event.action === "opened");
  const rate = opening?.rates["5"];
  const total = opening?.requests_5m ?? 0;
  const allowance = 100 - item.target;
  // The opening snapshot stores the unrounded multiplier and original target.
  const affected = rate == null || !total ? null : Math.round(total * rate * allowance / 100);
  const status = item.resolved_at ? "Resolved" : paused ? "Paused"
    : item.healthy_checks ? "Recovering" : "Active";

  return (
    <article className="card">
      <div className="card-header">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="card-title flex flex-wrap items-center gap-x-2">
            <Link
              className="inline-flex items-center gap-1 hover:underline underline-offset-4"
              to={routes.reports.path + search}
              aria-label={`View reports for ${item.service}`}
            >
              {item.service}
              <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
            <span className="text-neutral-foreground font-normal">
              {latency ? "Latency degradation" : "Elevated failure rate"}
            </span>
          </h2>
          <span className="badge badge-neutral">{item.environment}</span>
          <span className={item.severity === "critical" ? "badge badge-destructive" : "badge badge-warning"}>
            {item.severity}
          </span>
          <span className={item.resolved_at ? "badge badge-success" : "badge badge-neutral"}>
            {status}
          </span>
        </div>
        <p className="card-description">
          30-day SLO · {item.target}% {latency ? "of requests within 500 ms" : "successful requests"}
        </p>
      </div>
      <div className="card-content space-y-4 text-sm">
        {affected !== null && (
          <p className="leading-relaxed">
            In the 5 minutes before opening,{" "}
            <strong className="tabular-nums">
              {percent.format(100 * affected / total)}% of requests {latency ? "exceeded 500 ms" : "failed"}
            </strong>. The SLO allows {percent.format(allowance)}%.
          </p>
        )}
        <dl className="grid grid-cols-2 gap-4 rounded-lg bg-muted/50 p-3 sm:grid-cols-3">
          <div>
            <dt className="text-xs text-neutral-foreground">Affected requests · 5m</dt>
            <dd className="mt-1 font-mono font-medium">
              {affected === null ? "No data" : `${affected.toLocaleString()} of ${total.toLocaleString()}`}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-neutral-foreground">{item.resolved_at ? "Duration" : "Time since opening"}</dt>
            <dd className="mt-1 font-mono font-medium">
              {opening ? elapsed(opening.at, item.resolved_at ? Date.parse(item.resolved_at) : asOf) : "—"}
            </dd>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <dt className="text-xs text-neutral-foreground">Recovery</dt>
            <dd className="mt-1 font-mono font-medium">
              {paused ? "Checks paused" : `${item.healthy_checks}/${required} healthy checks`}
            </dd>
          </div>
        </dl>
        <ol aria-label="Incident timeline" className="space-y-2">
          {item.timeline.map((event) => (
            <li key={event.action} className="flex flex-wrap items-baseline gap-x-3">
              <span className="font-medium">{actions[event.action]}</span>
              <time className="font-mono text-xs text-neutral-foreground" dateTime={event.at}>
                {new Date(event.at).toLocaleString()}
              </time>
            </li>
          ))}
        </ol>
        <details className="border-t border-border pt-3">
          <summary className="cursor-pointer font-medium hover:underline">Error budget burn details</summary>
          <p className="my-2 text-xs text-neutral-foreground">
            1× is the planned rate. Each row shows the windows ending at that transition.
          </p>
          {item.timeline.map((event) => (
            <div key={event.action} className="flex flex-wrap gap-x-4 gap-y-1 py-1 text-xs">
              <span>{actions[event.action]} · {event.requests_5m.toLocaleString()} requests in 5m</span>
              {Object.entries(event.rates).map(([minutes, value]) => (
                <span key={minutes} className="font-mono">
                  {minutes}m {value == null ? "—" : value.toFixed(1) + "×"}
                </span>
              ))}
            </div>
          ))}
        </details>
      </div>
      {item.related_issues?.length > 0 && (
        <div className="card-footer flex-wrap gap-x-4 gap-y-2 text-sm">
          <span className="text-neutral-foreground">Related issues · 5m before opening</span>
          {item.related_issues.map((issue) => (
            <Link
              key={issue.id}
              className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
              to={routes.issues.path + search + "&id=" + encodeURIComponent(issue.id)}
            >
              {issue.title} · {issue.requests.toLocaleString()} {issue.requests === 1 ? "request" : "requests"}
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          ))}
        </div>
      )}
    </article>
  );
}

export default function Incidents() {
  const [status, setStatus] = useState<"active" | "paused" | "resolved">(
    "active",
  );
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<IncidentPage & { asOf: number }>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const result = await api.getIncidents(status, offset);
        if (stopped) return;
        setPage({ ...result, asOf: Date.now() });
        setFailed(false);
      } catch {
        if (!stopped) setFailed(true);
      }
      if (!stopped) timer = setTimeout(load, 60000);
    }
    void load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [status, offset]);

  function select(next: typeof status, start: number) {
    if (next === status && start === offset) return;
    setFailed(false);
    setPage(undefined);
    setStatus(next);
    setOffset(start);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Incidents"
        description={
          status === "paused"
            ? "Reactivating a service resumes evaluation of its open incidents."
            : "Review request impact at opening and track recovery. Updates every minute."
        }
      >
        <div className="segmented-switcher">
          {(["active", "paused", "resolved"] as const).map((tab) => (
            <button
              key={tab}
              className={
                status === tab ? "segmented-tab active" : "segmented-tab"
              }
              aria-pressed={status === tab}
              onClick={() => select(tab, 0)}
            >
              {tab === "active"
                ? "Active"
                : tab === "paused"
                  ? "Paused"
                  : "Resolved"}
            </button>
          ))}
        </div>
      </PageHeader>
      {failed && (
        <p role="alert">Unable to refresh incidents. Retrying in one minute.</p>
      )}
      {!failed && !page && (
        <Loading label="Loading incidents…" variant="rows" />
      )}
      {page?.items.length === 0 && (
        <section className="card">
          <EmptyState icon={Siren} title={`No ${status} incidents`}>
            <p>
              {status === "active"
                ? "Incidents open when a service burns its error budget too quickly across both alert windows."
                : status === "paused"
                  ? "Open incidents pause while their service is inactive."
                  : "Incidents move here after consecutive healthy checks."}
            </p>
            <Link
              className="button button-outline button-sm mt-4"
              to={routes.dashboard.path}
            >
              View service objectives
            </Link>
          </EmptyState>
        </section>
      )}
      {page?.items.map((item) => (
        <Timeline key={item.id} item={item} required={page.recovery_checks} asOf={page.asOf} paused={status === "paused"} />
      ))}
      <div className="flex gap-2">
        {offset > 0 && (
          <button
            className="button button-outline"
            onClick={() => select(status, offset - 50)}
          >
            Previous
          </button>
        )}
        {page?.has_more && (
          <button
            className="button button-outline"
            onClick={() => select(status, offset + 50)}
          >
            Next
          </button>
        )}
      </div>
    </div>
  );
}
