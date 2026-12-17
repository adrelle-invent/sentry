import EmptyState from "@/components/EmptyState";
import { Siren } from "lucide-react";
import { Link } from "react-router-dom";
import { routes } from "@/routes/manifest";
import Loading from "@/components/Loading";
import PageHeader from "@/components/PageHeader";
import { useEffect, useState } from "react";
import { api, type Incident, type IncidentPage } from "@/lib/api";

export function Timeline({
  item,
  required,
}: {
  item: Incident;
  required: number;
}) {
  const critical = item.severity === "critical";
  return (
    <article className="card">
      <div className="card-header">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="card-title">{item.service}</h2>
          <span className="badge badge-neutral">{item.environment}</span>
          <span
            className={
              critical ? "badge badge-destructive" : "badge badge-warning"
            }
          >
            {item.severity}
          </span>
          {item.resolved_at ? (
            <span className="badge badge-success">Resolved</span>
          ) : (
            item.healthy_checks > 0 && (
              <span className="badge badge-neutral">
                Recovering · {item.healthy_checks}/{required} checks
              </span>
            )
          )}
        </div>
        <p className="card-description">
          {item.target}%{" "}
          {item.objective === "success"
            ? "successful requests"
            : "of requests within 500 ms"}{" "}
          over 30 days
        </p>
      </div>
      <ol className="card-content space-y-3 text-sm">
        {item.timeline.map((event) => (
          <li
            key={event.action}
            className="flex flex-wrap items-baseline gap-x-4 gap-y-1"
          >
            <strong className="capitalize">{event.action}</strong>
            <time dateTime={event.at}>
              {new Date(event.at).toLocaleString()}
            </time>
            <span className="text-neutral-foreground">
              {event.requests_5m.toLocaleString()} requests in 5m
            </span>
            <div className="flex flex-wrap gap-3 tabular-nums">
              {Object.entries(event.rates).map(([minutes, rate]) => (
                <span key={minutes}>
                  {minutes}m {rate == null ? "—" : rate.toFixed(1) + "×"}
                </span>
              ))}
            </div>
          </li>
        ))}
      </ol>
    </article>
  );
}

export default function Incidents() {
  const [status, setStatus] = useState<"active" | "paused" | "resolved">(
    "active",
  );
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<IncidentPage>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const result = await api.getIncidents(status, offset);
        if (stopped) return;
        setPage(result);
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
            : "Error budget burn at each transition. Updates every minute."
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
        <Timeline key={item.id} item={item} required={page.recovery_checks} />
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
