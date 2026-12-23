import { ArrowUpRight, Clock3, Server, Siren, Target } from "lucide-react";
import { Link } from "react-router-dom";
import type { DashboardOverview } from "@/lib/api";
import { compliance } from "@/lib/compliance";
import { canManage, useSession } from "@/lib/session";
import { routes } from "@/routes/manifest";
import MetricGrid from "./MetricGrid";

type Service = DashboardOverview["services"][number];
const percent = (n: number | null) => n == null ? "—" : n.toFixed(3) + "%";
const reportPath = (s: Service) => routes.reports.path + "?service_id=" + encodeURIComponent(s.service_id);

export function DashboardMetrics({ report }: { report: DashboardOverview }) {
  const { services, incident_count, current: { requests, failures, slow_requests } } = report;
  const below = services.filter(s => compliance(s.current) === "Below target").length;
  const missing = services.filter(s => !s.current.requests).length;
  const rate = (bad: number) => percent(requests && bad != null ? 100 * (requests - bad) / requests : null);
  return <MetricGrid cards={[
    { label: "Services", value: services.length, detail: below + " below target · " + missing + " unmeasured", icon: Server },
    { label: "Request success", value: rate(failures), detail: requests.toLocaleString() + " eligible requests", icon: Target },
    { label: "Within 500 ms", value: rate(slow_requests), detail: requests && slow_requests != null ? slow_requests.toLocaleString() + " slow requests" : "No data", icon: Clock3 },
    { label: "Active incidents", value: incident_count, detail: "Open now", icon: Siren, tone: incident_count ? "text-warning" : undefined },
  ]} />;
}

function ServiceRow({ service }: { service: Service }) {
  const { current, name, environment } = service;
  const status = compliance(current);
  const badge = status === "Below target" ? "badge-danger" : status === "On target" ? "badge-success" : "badge-neutral";
  return (
    <div className="flex items-center justify-between gap-2 px-5 py-2.5">
      <div className="min-w-0">
        <Link className="block truncate text-sm font-medium hover:underline" to={reportPath(service)}>{name}</Link>
        <p className="flex flex-wrap gap-x-2 text-xs tabular-nums text-neutral-foreground">
          <span>{environment}</span>
          <span className={current.success_met === false ? "text-danger" : ""}>{percent(current.success_percent)} success</span>
          <span className={current.latency_met === false ? "text-danger" : ""}>{percent(current.latency_percent)} ≤500 ms</span>
        </p>
      </div>
      <span className={"badge shrink-0 " + badge}>{status}</span>
    </div>
  );
}

export default function ServiceObjectives({ report }: { report: DashboardOverview }) {
  const user = useSession();
  const { services } = report;
  const rank = (s: Service) => Number(compliance(s.current) === "Below target");
  const ordered = [...services].sort((a, b) => rank(b) - rank(a));
  const budgets = services.flatMap(service => {
    const used = service.current.budget_used_percent;
    return used == null ? [] : [{ service, remaining: Math.max(0, 100 - used) }];
  }).sort((a, b) => a.remaining - b.remaining).slice(0, 5);
  return (
    <div className={services.length ? "grid gap-4 lg:grid-cols-2" : ""}>
      <section className="card min-w-0 gap-0">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3">
          <h2 className="card-title">Service objectives · 30 days</h2>
          <Link className="button button-ghost button-sm" to={routes.reports.path}>
            Reports <ArrowUpRight size={14} />
          </Link>
        </header>
        {!services.length ? (
          <div className="p-5 space-y-3 text-sm">
            <p>Register a service to track request success and latency against its objectives.</p>
            {canManage(user) ? (
              <Link to={routes.settings.path} className="button button-primary">Set up services</Link>
            ) : <p>Ask your workspace administrator to add a service.</p>}
          </div>
        ) : (
          <div tabIndex={services.length > 5 ? 0 : undefined} role="region" aria-label="Service performance"
            className="max-h-72 overflow-y-auto divide-y divide-border">
            {ordered.map(service => <ServiceRow key={service.service_id} service={service} />)}
          </div>
        )}
      </section>
      {services.length > 0 && (
        <section className="card min-w-0 gap-0">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4">
            <h2 className="card-title">Success budget left · 30 days</h2>
            <span className="text-xs text-neutral-foreground">Lowest first</span>
          </header>
          {!budgets.length && <p className="p-5 text-sm text-neutral-foreground">No eligible requests.</p>}
          <div className="divide-y divide-border">
            {budgets.map(({ service, remaining }) => (
              <Link key={service.service_id} to={reportPath(service)} className="block px-5 py-3 hover:bg-muted">
                <div className="flex items-center gap-2 text-sm">
                  <span className="truncate font-medium">{service.name}</span>
                  <span className="text-xs text-neutral-foreground">{service.environment}</span>
                  <span className="ml-auto tabular-nums">{remaining.toFixed(1)}%</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted/80" aria-hidden="true">
                  <div className={"h-full rounded-full " + (remaining < 10 ? "bg-danger" : "bg-primary")}
                    style={{ width: remaining + "%" }} />
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
