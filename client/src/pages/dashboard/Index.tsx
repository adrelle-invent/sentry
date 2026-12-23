import Loading from "@/components/Loading";
import ServiceObjectives, { DashboardMetrics } from "@/components/ServiceObjectives";
import { useEffect, useState } from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import {
  api,
  type AuditIssue,
  type IncidentPage,
  type Report,
} from "@/lib/api";
import { routes } from "@/routes/manifest";
import PageHeader from "@/components/PageHeader";

type Snapshot = {
  report: Report;
  incidents: IncidentPage;
  issues: AuditIssue[];
  at: Date;
};
export function Overview({ report, incidents, issues }: Snapshot) {
  return (
    <>
      <DashboardMetrics
        report={report}
        activeIncidents={
          incidents.has_more
            ? incidents.items.length + "+"
            : incidents.items.length
        }
      />
      {incidents.items.length > 0 && (
        <section className="card">
          <header className="flex items-center justify-between px-5 py-3 border-b">
            <h2 className="card-title">Active incidents</h2>
            <Link
              className="button button-ghost button-sm"
              to={routes.incidents.path}
            >
              Timeline <ArrowUpRight size={14} />
            </Link>
          </header>
          <div className="px-5 py-2 divide-y divide-border">
            {incidents.items.slice(0, 5).map((item) => (
              <Link
                to={routes.incidents.path + "#" + item.id}
                className="flex flex-wrap gap-2 justify-between items-center py-3 hover:text-primary"
                key={item.id}
              >
                <div className="min-w-0">
                  <h3 className="text-sm font-medium break-words">
                    {item.service} · {item.objective === "latency" ? "Latency degradation" : "Elevated failure rate"}
                  </h3>
                  <p className="card-description">
                    {item.environment} · {item.target}% target
                  </p>
                </div>
                <span
                  className={`badge ${item.healthy_checks ? "badge-info" : item.severity === "critical" ? "badge-danger" : "badge-warning"}`}
                >
                  {item.healthy_checks ? "Recovering" : item.severity}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
      <ServiceObjectives report={report} />
      <section className="card">
        <header className="flex items-center justify-between px-5 py-3 border-b">
          <h2 className="card-title">Recent open issues</h2>
          <Link
            className="button button-ghost button-sm"
            to={routes.issues.path + "?status=open"}
          >
            View issues <ArrowUpRight size={14} />
          </Link>
        </header>
        <div className="px-5 py-2 divide-y divide-border">
          {!issues.length && (
            <p className="text-sm text-neutral-foreground">No open issues.</p>
          )}
          {issues.slice(0, 5).map((item) => (
            <Link
              to={routes.issues.path + "?id=" + encodeURIComponent(item.id)}
              key={item.id}
              className="flex items-center gap-3 py-3 hover:text-primary"
            >
              <span
                className={`badge ${item.severity === "CRI" ? "badge-danger" : "badge-neutral"}`}
              >
                {item.severity}
              </span>
              <span className="truncate text-sm font-medium">
                {item.title}
              </span>
              <ArrowUpRight className="ml-auto shrink-0" size={14} />
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}

export default function Dashboard() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    function load() {
      Promise.all([
        api.getReports("30d"),
        api.getIncidents("active", 0),
        api.getAuditIssues({ status: "open" }),
      ])
        .then(([report, incidents, issues]) => {
          if (active) {
            setSnapshot({ report, incidents, issues, at: new Date() });
            setFailed(false);
          }
        })
        .catch(() => {
          if (active) setFailed(true);
        })
        .finally(() => {
          if (!active) return;
          setBusy(false);
          timer = setTimeout(load, 60_000);
        });
    }
    load();
    return () => {
      clearTimeout(timer);
      active = false;
    };
  }, [revision]);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Dashboard"
        description={
          <>
            Current incidents and 30-day objectives · Refreshes every minute
            {snapshot && (
              <span className="hidden sm:inline">
                {" "}
                · Updated {snapshot.at.toLocaleTimeString()}
              </span>
            )}
          </>
        }
      >
        <button
          className="button button-outline"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setRevision((r) => r + 1);
          }}
        >
          <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
          Refresh
        </button>
      </PageHeader>
      {failed && (
        <p className="card-well text-danger" role="alert">
          Could not load dashboard data.{" "}
          {snapshot && "Showing the last successful update."} Refresh to retry.
        </p>
      )}
      {!snapshot && busy && (
        <Loading label="Loading dashboard…" variant="overview" />
      )}
      {snapshot && <Overview {...snapshot} />}
    </div>
  );
}
