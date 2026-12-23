import MetricGrid from "@/components/MetricGrid";
import { compliance } from "@/lib/compliance";
import { Link } from "react-router-dom";
import { ArrowUpRight, Target, Activity, Siren, Server } from "lucide-react";
import type { Report, ServiceReport } from "@/lib/api";
import { canManage, useSession } from "@/lib/session";
import { routes } from "@/routes/manifest";

function Metric({
  value,
  target,
  met,
}: {
  value: number | null;
  target: number;
  met: boolean | null;
}) {
  return (
    <div className="tabular-nums">
      <div
        className={met === false ? "font-semibold text-danger" : "font-medium"}
      >
        {value === null ? "—" : value.toFixed(3) + "%"}
      </div>
      <span className="text-xs text-neutral-foreground">Target {target}%</span>
    </div>
  );
}

function ServiceRow({
  service,
  defaults,
}: {
  service: ServiceReport;
  defaults: Report["objectives"];
}) {
  const { current, name, environment, objectives = defaults } = service;
  const status = compliance(current);
  const used = current.budget_used_percent;
  const remaining = used === null ? null : Math.max(0, 100 - used);
  return (
    <div className="grid grid-cols-2 gap-4 px-5 py-4 text-sm lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto] lg:items-center">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold break-words">
          <Link className="hover:underline underline-offset-4" to={routes.reports.path + "?service_id=" + encodeURIComponent(service.service_id)}>
            {name} <ArrowUpRight className="inline" size={14} aria-hidden="true" />
          </Link>
        </h3>
        <span className="text-xs text-neutral-foreground">
          {environment} · {current.requests.toLocaleString()} requests
        </span>
      </div>
      <div>
        <span className="lg:hidden text-xs text-neutral-foreground">
          Request success
        </span>
        <Metric
          value={current.success_percent}
          target={objectives.success_percent}
          met={current.success_met}
        />
      </div>
      <div>
        <span className="lg:hidden text-xs text-neutral-foreground">
          Within {objectives.latency_ms} ms
        </span>
        <Metric
          value={current.latency_percent}
          target={objectives.latency_percent}
          met={current.latency_met}
        />
      </div>
      <div className="max-lg:col-span-2">
        <span className="lg:hidden text-xs text-neutral-foreground">
          Success budget left
        </span>
        <p className="font-medium tabular-nums">
          {remaining === null ? "—" : remaining.toFixed(1) + "%"}
        </p>
        <div
          className="mt-2 h-1.5 rounded-full bg-muted overflow-hidden"
          aria-hidden="true"
        >
          {remaining !== null && (
            <div
              className={remaining < 10 ? "h-full bg-danger" : "h-full bg-primary"}
              style={{ width: remaining + "%" }}
            />
          )}
        </div>
      </div>
      <span
        className={`badge self-start lg:self-center justify-self-end max-lg:row-start-1 max-lg:col-start-2 lg:w-28 justify-center ${status === "Below target" ? "badge-danger" : status === "On target" ? "badge-success" : "badge-neutral"}`}
      >
        {status}
      </span>
    </div>
  );
}

export function DashboardMetrics({
  report,
  activeIncidents,
}: {
  report: Report;
  activeIncidents: number | string;
}) {
  const { services } = report;
  const count = (label: string) =>
    services.filter((s) => compliance(s.current) === label).length;
  const below = count("Below target");
  const missing = count("No data");
  const cards = [
    {
      label: "Services",
      value: services.length,
      detail: missing + " without data",
      icon: Server,
    },
    {
      label: "On target",
      value: count("On target"),
      detail: "Both SLOs met",
      icon: Target,
      tone: "text-success",
    },
    {
      label: "Below target",
      value: below,
      detail: "Missed an SLO",
      icon: Activity,
      tone: below ? "text-danger" : undefined,
    },
    {
      label: "Active incidents",
      value: activeIncidents,
      detail: "Open now",
      icon: Siren,
      tone: activeIncidents ? "text-warning" : undefined,
    },
  ];
  return <MetricGrid cards={cards} />;
}

export default function ServiceObjectives({ report }: { report: Report }) {
  const user = useSession();
  const { services, current } = report;
  const missing = services.some((s) => compliance(s.current) === "No data");
  return (
    <section className="card">
      <header className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b">
        <div>
          <h2 className="card-title">Service objectives · 30 days</h2>
          <p className="card-description">
            {current.requests.toLocaleString()} eligible requests ·{" "}
            {current.failures.toLocaleString()} server failures
          </p>
        </div>
        <Link
          className="button button-outline button-sm"
          to={routes.reports.path}
        >
          View reports <ArrowUpRight size={14} />
        </Link>
      </header>
      {!services.length ? (
        <div className="p-5 space-y-3 text-sm">
          <p>
            Register a service to track request success and latency against
            its objectives.
          </p>
          {canManage(user) ? (
            <Link to={routes.settings.path} className="button button-primary">
              Set up services
            </Link>
          ) : (
            <p>Ask your workspace administrator to add a service.</p>
          )}
        </div>
      ) : (
        <>
          <div className="hidden lg:grid grid-cols-[1.4fr_1fr_1fr_1fr_auto] gap-4 px-5 py-2 bg-muted/50 text-xs font-medium text-neutral-foreground">
            <span>Service</span>
            <span>Request success</span>
            <span>Within {report.objectives.latency_ms} ms</span>
            <span>Success budget left</span>
            <span className="w-28 text-center">SLO status</span>
          </div>
          <div
            tabIndex={services.length > 3 ? 0 : undefined}
            role="region"
            aria-label="Service performance"
            className={`divide-y divide-border ${services.length > 3 ? "max-h-96 overflow-y-auto" : ""}`}
          >
            {[...services]
              .sort(
                (a, b) =>
                  Number(compliance(b.current) === "Below target") -
                  Number(compliance(a.current) === "Below target"),
              )
              .map((service) => (
                <ServiceRow
                  key={service.service_id}
                  service={service}
                  defaults={report.objectives}
                />
              ))}
          </div>
          {missing && (
            <p className="text-sm px-5 py-3 border-t text-neutral-foreground">
              Services need eligible HTTP request completions before SLOs can
              be evaluated.
            </p>
          )}
        </>
      )}
    </section>
  );
}
