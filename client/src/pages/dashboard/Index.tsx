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
import EventTrend from "@/components/EventTrend";

type Snapshot = {
  report: Report;
  incidents: IncidentPage;
  issues: AuditIssue[];
  at: Date;
};
const rate = (value: number | null) =>
  value === null ? "No data" : value.toFixed(3) + "%";

export function Overview({ report, incidents, issues }: Snapshot) {
  const { current } = report;
  return (
    <>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {[
          [
            "Eligible requests",
            current.requests.toLocaleString(),
            current.failures.toLocaleString() + " server failures",
          ],
          [
            "Request success",
            rate(current.success_percent),
            "2xx and 3xx responses",
          ],
          ["Within 500 ms", rate(current.latency_percent), "Eligible requests"],
          [
            "Active incidents",
            incidents.items.length + (incidents.has_more ? "+" : ""),
            "Currently open",
          ],
        ].map(([label, value, hint]) => (
          <div className="card p-4 gap-1" key={label}>
            <span className="text-sm font-medium">{label}</span>
            <strong className="text-xl lg:text-2xl font-semibold tracking-tight tabular-nums break-words">
              {value}
            </strong>
            <span className="text-xs text-neutral-foreground">{hint}</span>
          </div>
        ))}
      </div>
      {!current.events && (
        <div className="card-well text-sm">
          No events recorded in the past 24 hours. Check the service and its API
          key, then send a request completion.
        </div>
      )}
      <div className="grid gap-5 xl:grid-cols-2">
        <section className="card">
          <header className="card-header flex-row items-center justify-between">
            <h2 className="card-title">Active incidents</h2>
            <Link
              className="button button-ghost button-sm"
              to={routes.incidents.path}
            >
              Timeline <ArrowUpRight size={14} />
            </Link>
          </header>
          <div className="card-content divide-y divide-border">
            {incidents.items.length === 0 && (
              <p className="text-sm text-neutral-foreground">
                No open incidents.
              </p>
            )}
            {incidents.items.slice(0, 5).map((item) => (
              <div
                className="flex flex-wrap gap-2 justify-between items-center py-3"
                key={item.id}
              >
                <div className="min-w-0">
                  <h3 className="text-sm font-medium break-words">
                    {item.service} · {item.objective}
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
              </div>
            ))}
          </div>
        </section>
        <section className="card">
          <header className="card-header flex-row items-center justify-between">
            <h2 className="card-title">Open issues</h2>
            <Link
              className="button button-ghost button-sm"
              to={routes.issues.path + "?status=open"}
            >
              View issues <ArrowUpRight size={14} />
            </Link>
          </header>
          <div className="card-content divide-y divide-border">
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
      </div>
      <EventTrend points={report.trend} />
      <section className="card">
        <div className="card-header flex-row justify-between items-center">
          <h2 className="card-title">Service performance</h2>
          <Link
            className="button button-ghost button-sm"
            to={routes.reports.path}
          >
            Reports <ArrowUpRight size={14} />
          </Link>
        </div>
        <div className="card-content">
          {!report.services.length ? (
            <p className="text-sm text-neutral-foreground">
              No registered services.
            </p>
          ) : (
            <div className="table-container overflow-x-auto">
              <table
                className="table whitespace-nowrap"
                aria-label="Service performance in the last 24 hours"
              >
                <thead>
                  <tr>
                    <th>Service</th>
                    <th>Environment</th>
                    <th>Requests</th>
                    <th>Success</th>
                    <th>Within 500 ms</th>
                  </tr>
                </thead>
                <tbody>
                  {report.services.map((s) => (
                    <tr key={s.service_id}>
                      <td>{s.name}</td>
                      <td>{s.environment}</td>
                      <td>{s.current.requests.toLocaleString()}</td>
                      <td>{rate(s.current.success_percent)}</td>
                      <td>{rate(s.current.latency_percent)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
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
    Promise.all([
      api.getReports("24h"),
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
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Dashboard"
        description={
          <>
            Last 24 hours
            {snapshot && " · Updated " + snapshot.at.toLocaleTimeString()}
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
      {!snapshot && busy && <p role="status">Loading dashboard…</p>}
      {snapshot && <Overview {...snapshot} />}
    </div>
  );
}
