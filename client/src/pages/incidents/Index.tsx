import LoadError from "@/components/LoadError";
import EmptyState from "@/components/EmptyState";
import { ArrowUpRight, ChevronDown, Siren } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { routes } from "@/routes/manifest";
import Loading from "@/components/Loading";
import PageHeader from "@/components/PageHeader";
import { useEffect, useState } from "react";
import { api, type Incident, type IncidentPage } from "@/lib/api";

const percent = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const actions = { opened: "Opened", escalated: "Escalated to critical", resolved: "Resolved" };

function elapsed(start: string, end: number) {
  const minutes = Math.max(0, Math.floor((end - Date.parse(start)) / 60000));
  if (!minutes) return "Under 1 minute";
  const units = (n: number, unit: string) => n ? `${n} ${unit}${n === 1 ? "" : "s"}` : "";
  const hours = Math.floor(minutes / 60);
  const parts = hours < 24
    ? [units(hours, "hour"), units(minutes % 60, "minute")]
    : [units(Math.floor(hours / 24), "day"), units(hours % 24, "hour")];
  return parts.filter(Boolean).join(" ");
}

export function Timeline({
  item, required, asOf, paused = false,
}: {
  item: Incident;
  required: number;
  asOf: number;
  paused?: boolean;
}) {
  const { hash } = useLocation();
  const selected = hash === "#" + item.id;
  useEffect(() => {
    if (selected) document.getElementById(item.id)?.scrollIntoView({ block: "center" });
  }, [selected, item.id]);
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
    <article id={item.id} className="card gap-0 p-4 text-sm target:ring-2 target:ring-primary">
      <div className="space-y-1.5">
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
        {affected !== null && (
          <p className="leading-relaxed">
            In the 5 minutes before opening,{" "}
            <strong className="tabular-nums">
              {percent.format(100 * affected / total)}% of requests {latency ? "exceeded 500 ms" : "failed"}
            </strong>. The SLO allows {percent.format(allowance)}%.
          </p>
        )}
      </div>
      <details open={selected} className="group mt-2">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 rounded text-xs focus-visible:ring-2 focus-visible:ring-primary [&::-webkit-details-marker]:hidden">
          <span className="text-neutral-foreground">
            {item.resolved_at ? "Duration" : "Time since opening"} ·{" "}
            {opening ? elapsed(opening.at, item.resolved_at ? Date.parse(item.resolved_at) : asOf) : "—"}
          </span>
          {!!item.related_issues?.length && (
            <span className="text-neutral-foreground">
              {item.related_issues.length} related {item.related_issues.length === 1 ? "issue" : "issues"}
            </span>
          )}
          <span className="ml-auto inline-flex items-center gap-1 py-1 font-medium hover:underline">
            Details
            <span className="sr-only"> for {item.service}</span>
            <ChevronDown size={14} aria-hidden="true" className="group-open:rotate-180" />
          </span>
        </summary>
        <div className="mt-3 space-y-3 border-t border-border pt-3">
          <dl className="flex flex-wrap gap-x-8 gap-y-2">
            <div>
              <dt className="text-xs text-neutral-foreground">Affected requests · 5 minutes</dt>
              <dd className="mt-1 font-mono font-medium">
                {affected === null ? "No data" : `${affected.toLocaleString()} of ${total.toLocaleString()}`}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-neutral-foreground">Recovery</dt>
              <dd className="mt-1 font-mono font-medium">
                {paused ? "Checks paused" : `${item.healthy_checks}/${required} healthy checks`}
              </dd>
            </div>
          </dl>
          <ol aria-label="Incident timeline" className="space-y-2 border-t border-border pt-3">
            {item.timeline.map((event) => (
              <li key={event.action} className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-medium">{actions[event.action]}</span>
                <time className="font-mono text-xs text-neutral-foreground" dateTime={event.at}>
                  {new Date(event.at).toLocaleString()}
                </time>
              </li>
            ))}
          </ol>
          {item.related_issues?.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-2 border-t border-border pt-3">
              <span className="text-neutral-foreground">Related issues · 5 minutes before opening</span>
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
        </div>
      </details>
    </article>
  );
}

export default function Incidents() {
  const [params] = useSearchParams();
  const incidentId = params.get("incident_id") || undefined;
  return <IncidentList key={incidentId} incidentId={incidentId} />;
}

function IncidentList({ incidentId }: { incidentId?: string }) {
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
        const result = await api.getIncidents(status, offset, incidentId);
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
  }, [status, offset, incidentId]);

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
        {incidentId ? (
          <Link to={routes.incidents.path} className="button button-outline">All incidents</Link>
        ) : <div className="segmented-switcher">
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
        </div>}
      </PageHeader>
      {failed && (
        <LoadError title="Couldn’t refresh incidents" detail="Retrying automatically in one minute." />
      )}
      {!failed && !page && (
        <Loading label="Loading incidents…" variant="rows" />
      )}
      {incidentId && page?.items.length === 0 && <p role="status">Incident unavailable.</p>}
      {!incidentId && page?.items.length === 0 && (
        <section className="card">
          <EmptyState icon={Siren} title={`No ${status} incidents`}>
            <p>
              {status === "active"
                ? "Incidents appear here when a service has sustained failures or slow requests."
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
        <Timeline key={item.id} item={item} required={page.recovery_checks} asOf={page.asOf} paused={item.paused ?? status === "paused"} />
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
