import LoadError from "@/components/LoadError";
import ServiceFilter from "@/components/ServiceFilter";
import { useSearchParams } from "react-router-dom";
import MetricGrid from "@/components/MetricGrid";
import { compliance } from "@/lib/compliance";
import Loading from "@/components/Loading";
import PageHeader from "@/components/PageHeader";
import AnnualHistory from "./AnnualHistory";
import { useEffect, useState } from "react";
import {
  Activity,
  Clock3,
  Download,
  Gauge,
  RefreshCw,
  Target,
} from "lucide-react";
import BudgetBurn from "./BudgetBurn";
import RequestTrend from "./RequestTrend";
import {
  api,
  type Measurements,
  type Report,
  type ReportPeriod,
} from "@/lib/api";

const count = (value: number) => value.toLocaleString();
const percent = (value: number | null) =>
  value === null ? "—" : value.toFixed(3) + "%";
const latency = (value: number | null, n: number) =>
  !n ? "—" : value === null ? ">10 s" : `≤${count(value)} ms`;
const periods: Record<ReportPeriod, string> = {
  "24h": "24 hours",
  "7d": "7 days",
  "30d": "30 days",
};

function grade(m: Measurements) {
  const label = compliance(m);
  return {
    label,
    style:
      label === "On target"
        ? "badge-success"
        : label === "Below target"
          ? "badge-danger"
          : "badge-neutral",
  };
}

function change(current: number | null, previous: number | null) {
  if (current === null || previous === null) return "No comparison data";
  const diff = current - previous;
  return `${diff > 0 ? "+" : ""}${diff.toFixed(3)} pp vs prior period`;
}

function exportCsv(report: Report) {
  const rows = [
    [
      "Service",
      "Environment",
      "Start UTC",
      "End UTC (exclusive)",
      "Events",
      "Errors",
      "Eligible requests",
      "5xx",
      "Excluded 4xx",
      "Success %",
      "Success target %",
      "Latency threshold ms",
      "Within threshold %",
      "Latency target %",
      "P50 upper ms",
      "P95 upper ms",
      "P99 upper ms",
      "Allowed failures",
      "Success budget used %",
      "Slow requests",
      "Allowed slow requests",
      "Latency budget used %",
      "Standing",
    ],
    ...report.services.map(
      ({ slug, environment, current: m, objectives = report.objectives }) => [
        slug,
        environment,
        report.start,
        report.end,
        m.events,
        m.errors,
        m.requests,
        m.failures,
        m.client_errors,
        m.success_percent,
        objectives.success_percent,
        objectives.latency_ms,
        m.latency_percent,
        objectives.latency_percent,
        ...[m.p50_ms, m.p95_ms, m.p99_ms].map(
          (ms) => ms ?? (m.requests ? ">10000" : ""),
        ),
        m.failures_allowed,
        m.budget_used_percent,
        m.slow_requests,
        m.slow_requests_allowed,
        m.latency_budget_used_percent,
        grade(m).label,
      ],
    ),
  ];
  const csv = rows
    .map((row) =>
      row
        .map((value) => {
          const text = String(value ?? "").replace(/^[=+@-]/, "'$&");
          return '"' + text.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `service-objectives-${report.period}-${report.end.slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Summary({ report }: { report: Report }) {
  const { current: m, previous: p, objectives: o } = report;
  const cards = [
    {
      label: "Eligible requests",
      icon: Activity,
      value: count(m.requests),
      detail: `${count(m.client_errors)} client errors excluded`,
    },
    {
      label: "Request success",
      icon: Target,
      value: percent(m.success_percent),
      detail: change(m.success_percent, p.success_percent),
      tone:
        m.success_met === null
          ? ""
          : m.success_met
            ? "text-success"
            : "text-danger",
    },
    {
      label: `Within ${o.latency_ms} ms`,
      icon: Clock3,
      value: percent(m.latency_percent),
      detail: change(m.latency_percent, p.latency_percent),
      tone:
        m.latency_met === null
          ? ""
          : m.latency_met
            ? "text-success"
            : "text-warning",
    },
    {
      label: "Success budget used",
      icon: Gauge,
      value:
        m.budget_used_percent === null
          ? "—"
          : m.budget_used_percent.toFixed(1) + "%",
      detail: m.requests
        ? `${count(m.failures)} failures · ${count(m.failures_allowed ?? 0)} allowed`
        : "No eligible requests",
      tone: (m.budget_used_percent ?? 0) > 100 ? "text-danger" : "text-warning",
    },
  ];
  const eligible = report.services.filter((s) => s.current.requests);
  const met = eligible.filter(
    (s) => s.current.success_met && s.current.latency_met,
  ).length;
  return (
    <>
      <MetricGrid cards={cards} />
      <RequestTrend report={report} />
      <section className="card">
        <div className="card-header">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="card-title">Service objectives</h2>
            <span
              className={`badge ${eligible.length === 0 ? "badge-neutral" : met === eligible.length ? "badge-success" : "badge-warning"}`}
            >
              {eligible.length
                ? `${met} of ${eligible.length} measured services on target`
                : "No request data"}
            </span>
          </div>
          <p className="card-description">
            Overall target {o.success_percent}% successful requests and{" "}
            {o.latency_percent}% within {o.latency_ms} ms over {o.window_days}{" "}
            days.{" "}
            {report.period !== "30d" && "This shorter window is a preview."}
          </p>
        </div>
        <div className="card-content">
          {!m.requests && (
            <div className="card-well text-sm mb-4">
              <strong>Waiting for request telemetry</strong>
              <p className="mt-1 text-neutral-foreground">
                Send <code>http.request.completed</code> events with HTTP
                status, duration, method and endpoint. Ordinary logs still
                appear in the trend chart.
              </p>
            </div>
          )}
          {report.services.length > 0 && (
            <div tabIndex={0} className="table-container overflow-x-auto">
              <table className="table table-hover whitespace-nowrap">
                <thead>
                  <tr>
                    <th>Service</th>
                    <th>Requests</th>
                    <th>5xx</th>
                    <th>Success</th>
                    <th>≤{o.latency_ms} ms</th>
                    <th>P95</th>
                    <th>Success budget used</th>
                    <th>Latency budget used</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {report.services.map((s) => {
                    const c = s.current;
                    const status = grade(c);
                    return (
                      <tr key={s.service_id}>
                        <td>
                          <strong>{s.name}</strong>
                          <div className="text-xs text-neutral-foreground">
                            {s.environment}
                          </div>
                        </td>
                        <td className="table-numeric">{count(c.requests)}</td>
                        <td className="table-numeric">{count(c.failures)}</td>
                        <td
                          className={
                            c.success_met === false
                              ? "text-danger font-semibold"
                              : ""
                          }
                        >
                          {percent(c.success_percent)}
                          <div className="text-xs text-neutral-foreground">
                            Goal {(s.objectives ?? o).success_percent}%
                          </div>
                        </td>
                        <td
                          className={
                            c.latency_met === false
                              ? "text-danger font-semibold"
                              : ""
                          }
                        >
                          {percent(c.latency_percent)}
                          <div className="text-xs text-neutral-foreground">
                            Goal {(s.objectives ?? o).latency_percent}%
                          </div>
                        </td>
                        <td>{latency(c.p95_ms, c.requests)}</td>
                        <td>
                          {c.budget_used_percent === null
                            ? "—"
                            : c.budget_used_percent.toFixed(1) + "%"}
                          {c.failures_allowed !== null && (
                            <div className="text-xs text-neutral-foreground">
                              {count(c.failures)} failed · {count(c.failures_allowed)} allowed
                            </div>
                          )}
                        </td>
                        <td>
                          {c.latency_budget_used_percent == null
                            ? "—"
                            : c.latency_budget_used_percent.toFixed(1) + "%"}
                          {c.slow_requests_allowed != null && (
                            <div className="text-xs text-neutral-foreground">
                              {count(c.slow_requests)} slow · {count(c.slow_requests_allowed)} allowed
                            </div>
                          )}
                        </td>
                        <td>
                          <span className={`badge ${status.style}`}>
                            {status.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="card-footer flex-wrap gap-x-5 gap-y-2">
          <span className="font-semibold">Latency bounds</span>
          {([50, 95, 99] as const).map((p) => (
            <span key={p} className="font-mono">
              P{p} {latency(m[`p${p}_ms`], m.requests)}
            </span>
          ))}
        </div>
      </section>
      <BudgetBurn services={report.services} />
      <details className="card p-4 text-sm">
        <summary className="cursor-pointer font-semibold">
          How these metrics are calculated
        </summary>
        <div className="mt-3 space-y-2 text-neutral-foreground">
          <p>
            Each HTTP completion counts once. Responses in the 2xx and 3xx
            ranges count as successes, 5xx as failures. Both contribute to
            latency. Client errors (4xx) are reported separately.
          </p>
          <p>
            Each service has separate allowances for failures and slow requests.
            The display rounds allowances down to whole
            requests. Totals weight services by traffic. Each service is
            evaluated separately.
          </p>
          <p>
            Latency percentiles show upper histogram bounds. Changes are in
            percentage points against the preceding equal window. Trends use
            eligible requests grouped by occurrence time. Missing request data
            cannot establish uptime.
          </p>
        </div>
      </details>
    </>
  );
}

export default function ReportsList() {
  const [period, setPeriod] = useState<ReportPeriod>("30d");
  const [params, setParams] = useSearchParams();
  const history = params.get("view") === "history";
  const service = params.get("service_id") ?? "";
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    report?: Report;
    error?: string;
  }>();
  const key = JSON.stringify([service, period, revision]);
  const loading = result?.key !== key;
  const report = loading ? undefined : result?.report;
  useEffect(() => {
    if (history) return;
    let active = true;
    api
      .getReports(period, service)
      .then((data) => {
        if (!active) return;
        setResult({ key, report: data });
      })
      .catch((error) => {
        if (active)
          setResult({
            key,
            error:
              error instanceof Error
                ? error.message
                : "Could not load service reports.",
          });
      });
    return () => {
      active = false;
    };
  }, [history, key, period, service]);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Reliability reports"
        description="Request success, latency and error budgets by service."
      >
        <div className="flex gap-2">
          <button
            className="button button-outline"
            disabled={!history && loading}
            onClick={() => setRevision((x) => x + 1)}
          >
            <RefreshCw size={15} className={!history && loading ? "animate-spin" : ""} />
            Refresh
          </button>
          {!history && <button
            className="button button-default"
            disabled={!report?.services.length}
            onClick={() => report && exportCsv(report)}
          >
            <Download size={15} />
            Export CSV
          </button>}
        </div>
      </PageHeader>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="segmented-switcher" role="group" aria-label="Report view">
          {["Reliability", "Annual history"].map((label, index) => (
            <button
              key={label}
              className={history === Boolean(index) ? "segmented-tab active" : "segmented-tab"}
              aria-pressed={history === Boolean(index)}
              onClick={() => {
                const next = new URLSearchParams(params);
                if (index) next.set("view", "history");
                else next.delete("view");
                setParams(next);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="min-w-0 w-full sm:w-64">
          <ServiceFilter />
        </div>
      </div>
      {history ? (
        <AnnualHistory service={service} revision={revision} />
      ) : (
        <>
          <div className="card p-4 flex-row flex-wrap items-center gap-3">
            <div className="segmented-switcher">
              {(Object.keys(periods) as ReportPeriod[]).map((id) => (
                <button
                  key={id}
                  className={`segmented-tab ${period === id ? "active" : ""}`}
                  aria-pressed={period === id}
                  onClick={() => setPeriod(id)}
                >
                  {periods[id]}
                </button>
              ))}
            </div>
            {report && (
              <span className="text-xs text-neutral-foreground sm:ml-auto">
                {new Date(report.start).toLocaleString()} –{" "}
                {new Date(report.end).toLocaleString()}
              </span>
            )}
          </div>
          {loading ? (
            <Loading label="Loading report…" variant="overview" />
          ) : report ? (
            <Summary report={report} />
          ) : (
            <LoadError
              title="Couldn’t load the reliability report"
              detail={result?.error}
              retry={() => setRevision((x) => x + 1)}
            />
          )}
        </>
      )}
    </div>
  );
}
