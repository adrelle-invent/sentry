import TrafficCharts from "@/components/charts/TrafficCharts";
import LoadError from "@/components/LoadError";
import Loading from "@/components/Loading";
import ServiceObjectives, { DashboardMetrics } from "@/components/ServiceObjectives";
import { useEffect, useState } from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { api, type DashboardOverview } from "@/lib/api";
import { routes } from "@/routes/manifest";
import PageHeader from "@/components/PageHeader";

type Snapshot = DashboardOverview & { at: Date };
export function Overview(report: Snapshot) {
  const { incidents, issues } = report;
  return (
    <>
      <DashboardMetrics report={report} />
      <div className="grid gap-4">
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="card min-w-0 gap-0">
            <header className="flex items-center flex-wrap justify-between px-5 py-3 border-b">
              <h2 className="card-title">Active incidents</h2>
              <Link
                className="button button-ghost button-sm"
                to={routes.incidents.path}
              >
                Timeline <ArrowUpRight size={14} />
              </Link>
            </header>
            <div className="px-5 py-2 divide-y divide-border">
              {!incidents.length && <p className="py-3 text-sm text-neutral-foreground">No active incidents.</p>}
              {incidents.map((item) => (
                <Link
                  to={routes.incidents.path + "#" + item.id}
                  className="flex flex-wrap gap-2 justify-between items-center py-2.5 hover:text-primary"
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

          <section className="card min-w-0 gap-0">
            <header className="flex items-center flex-wrap justify-between px-5 py-3 border-b">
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
              {issues.map((item) => (
                <Link
                  to={routes.issues.path + "?id=" + encodeURIComponent(item.id)}
                  key={item.id}
                  className="flex items-center gap-3 py-2.5 hover:text-primary"
                >
                  <span
                    className={`badge ${item.severity === "CRI" ? "badge-danger" : "badge-neutral"}`}
                  >
                    {item.severity}
                  </span>
                  <span className="line-clamp-2 break-words text-sm font-medium">
                    {item.title}
                  </span>
                  <ArrowUpRight className="ml-auto shrink-0" size={14} />
                </Link>
              ))}
            </div>
          </section>
        </div>
        {report.trend?.some(point => point.requests > 0) && (
          <div className="grid gap-4 lg:order-first lg:grid-cols-2">
            <TrafficCharts trend={report.trend} interval="hourly" dashboard />
          </div>
        )}
      </div>
      <ServiceObjectives report={report} />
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
    let pending = false;
    function load() {
      clearTimeout(timer);
      if (document.hidden || pending) return;
      pending = true;
      api.getOverview()
        .then((data) => {
          if (active) {
            setSnapshot({ ...data, at: new Date() });
            setFailed(false);
          }
        })
        .catch(() => {
          if (active) setFailed(true);
        })
        .finally(() => {
          if (!active) return;
          pending = false;
          setBusy(false);
          timer = setTimeout(load, 60_000);
        });
    }
    load();
    document.addEventListener("visibilitychange", load);
    return () => {
      document.removeEventListener("visibilitychange", load);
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
                {snapshot.evaluated_at && (
                  <> · Last SLO check {new Date(snapshot.evaluated_at).toLocaleString()}</>
                )}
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
        <LoadError
          title="Couldn’t refresh the dashboard"
          detail={snapshot ? "Showing the last successful update. Refresh to retry." : "Refresh to retry."}
        />
      )}
      {!snapshot && busy && (
        <Loading label="Loading dashboard…" variant="overview" />
      )}
      {snapshot && <Overview {...snapshot} />}
    </div>
  );
}
