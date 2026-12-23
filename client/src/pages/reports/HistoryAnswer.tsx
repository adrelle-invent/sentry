import { Activity, ArrowUpRight, Clock3, Siren, Target } from "lucide-react";
import { Link } from "react-router-dom";
import MetricGrid from "@/components/MetricGrid";
import type { HistoryReport, HistoryResults } from "@/lib/api";
import { routes } from "@/routes/manifest";
import { shift } from "./interpretQuestion";
import RequestTrend from "./RequestTrend";

const count = (n: number) => n.toLocaleString();
const percent = (n: number | null) => n === null ? "No data" : n.toFixed(3) + "%";
const issueLink = (item: { id: string; service_id: string }) =>
  routes.issues.path + "?" + new URLSearchParams({ id: item.id, service_id: item.service_id });

function Performance({ data }: { data: HistoryReport }) {
  const monthly = shift(data.start, 45) <= data.end;
  const daily = new Map(data.daily.map((row) => [row.day, row]));
  const groups = new Map<string, { timestamp: string; requests: number; failures: number; slow_requests: number }>();
  for (let day = data.start; day <= data.end; day = shift(day, 1)) {
    const row = daily.get(day);
    const key = monthly ? day.slice(0, 7) : day;
    const point = groups.get(key) ?? { timestamp: day + "T00:00:00Z", requests: 0, failures: 0, slow_requests: 0 };
    if (row) {
      point.requests += row.requests;
      point.failures += row.failures;
      point.slow_requests += row.requests - row.fast;
    }
    groups.set(key, point);
  }
  return <RequestTrend report={{ period: monthly ? "monthly" : "daily", trend: [...groups.values()] }} />;
}

function Findings({ data }: { data: HistoryResults }) {
  const fixes = data.intent === "fixes";
  return (
    <section className="space-y-3 text-sm">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="card-title">{fixes ? "Recorded fixes" : "Matching issues"}</h2>
        {data.mode !== "recorded" && (
          <span className="text-xs text-neutral-foreground">
            {data.mode === "hybrid" ? "Keyword and semantic search"
              : data.mode === "keyword_fallback" ? "Semantic search unavailable. Showing keyword matches."
                : "Keyword search"}
          </span>
        )}
      </header>
      <p className="card-description" role="status">
        {data.items.length ? "Issues occurred in this period. The latest recorded fix may be outside it."
          : fixes ? "No recorded fixes matched. Try a different service or date range."
            : "No matching issues found. Try different keywords or dates."}
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        {data.items.map(item => (
          <article key={item.id} className="card min-w-0 gap-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs text-neutral-foreground">{item.service}</span>
              <span className="badge badge-neutral">{item.status}</span>
            </div>
            <h3>
              <Link className="break-words font-medium hover:underline" to={issueLink(item)}>
                {item.title} <ArrowUpRight className="inline" size={14} aria-hidden="true" />
              </Link>
            </h3>
            {!fixes && item.root_cause && <p className="break-words"><strong>Root cause</strong> · {item.root_cause}</p>}
            {item.note && item.created_at ? (
              <div className="rounded-md bg-muted/60 p-3">
                <p className="mb-1 text-xs font-medium text-neutral-foreground">Resolution · {item.created_at.slice(0, 10)}</p>
                <p className="whitespace-pre-wrap break-words">{item.note}</p>
              </div>
            ) : <p className="text-neutral-foreground">No recorded fix.</p>}
            {fixes && item.root_cause && (
              <details><summary className="cursor-pointer font-medium">Root cause</summary>
                <p className="mt-2 break-words">{item.root_cause}</p>
              </details>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

function IssueDistribution({ data }: { data: HistoryReport }) {
  const top = data.issues.slice(0, 4);
  const other = data.occurrences - top.reduce((sum, item) => sum + item.occurrences, 0);
  const rows = top.map(item => ({
    id: item.id, label: item.service + " · " + item.title, value: item.occurrences,
  }));
  if (other > 0) rows.push({ id: "other", label: "Other issues", value: other });
  return (
    <section className="card min-w-0 gap-3 p-4">
      <header>
        <h2 className="card-title">Share of issue occurrences</h2>
        <p className="card-description">{count(data.issue_count)} {data.issue_count === 1 ? "issue" : "distinct issues"} · {count(data.occurrences)} occurrences</p>
      </header>
      {rows.map(row => {
        const share = 100 * row.value / data.occurrences;
        return (
          <div key={row.id}>
            <div className="flex justify-between gap-3 text-xs">
              <span className="truncate" title={row.label}>{row.label}</span>
              <span className="shrink-0 tabular-nums">{count(row.value)} · {share.toFixed(1)}%</span>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-muted" aria-hidden="true">
              <div className={`h-full rounded-full ${row.id === "other" ? "bg-neutral-foreground" : "bg-primary"}`}
                style={{ width: share + "%" }} />
            </div>
          </div>
        );
      })}
    </section>
  );
}

function Issues({ data }: { data: HistoryReport }) {
  return (
    <section className="card min-w-0 gap-0">
      <h2 className="card-title border-b px-4 py-3">Most frequent issues</h2>
      <div className="divide-y divide-border">
        {data.issues.map(item => (
          <Link key={item.id} to={issueLink(item)} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted">
            <div className="min-w-0">
              <p className="line-clamp-2 break-words text-sm font-medium">{item.title}</p>
              <p className="truncate text-xs text-neutral-foreground">{item.service} · {item.status}</p>
            </div>
            <span className="text-right text-sm tabular-nums">{count(item.occurrences)}
              <span className="block text-xs text-neutral-foreground">occurrences</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function Incidents({ data }: { data: HistoryReport }) {
  return (
    <section className="card min-w-0 gap-0">
      <h2 className="card-title border-b px-4 py-3">Recent incident transitions</h2>
      <div className="divide-y divide-border">
        {data.incidents.map(item => (
          <Link key={item.id} className="flex items-start gap-3 px-4 py-3 hover:bg-muted"
            to={routes.incidents.path + "?incident_id=" + item.id + "#" + item.id}>
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-medium">
                {item.service} · {item.objective === "latency" ? "Latency degradation" : "Elevated failure rate"}
              </p>
              <p className="text-xs text-neutral-foreground">
                <span className="inline-block">Opened {item.opened_at.slice(0, 10)}</span>
                {item.resolved_at && <> · <span className="inline-block">Recovered {item.resolved_at.slice(0, 10)}</span></>}
              </p>
            </div>
            <span className={"badge " + (item.severity === "critical" ? "badge-danger" : "badge-warning")}>{item.severity}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function comparison(value: number | null, prior: number) {
  if (value === null) return undefined;
  const change = value - prior;
  return (change > 0 ? "+" : "") + change.toFixed(3) + " pp vs prior period";
}

function answer(data: HistoryReport) {
  if (data.summary) return data.summary;
  if (data.intent === "issues") {
    const top = data.issues[0];
    return top ? top.title + " was the most frequent issue with " + count(top.occurrences) + " occurrences."
      : "No issues recorded during this period.";
  }
  const transitions = count(data.opened) + (data.opened === 1 ? " incident opened" : " incidents opened")
    + " and " + count(data.recovered) + (data.recovered === 1 ? " recovery was recorded." : " recoveries were recorded.");
  if (data.intent === "incidents") return transitions;
  const traffic = data.requests
    ? count(data.failures) + " of " + count(data.requests) + " eligible requests failed."
    : "No eligible requests were recorded.";
  return traffic + " " + transitions;
}

export default function HistoryAnswer({ data }: { data: HistoryReport | HistoryResults }) {
  if ("items" in data) return <Findings data={data} />;
  const prior = data.previous;
  const showTraffic = data.intent === "summary" || data.intent === "overview";
  const traffic = showTraffic && data.requests > 0 && data.start !== data.end;
  const issues = data.intent !== "incidents" && data.issues.length > 0;
  const incidents = data.intent !== "issues" && data.incidents.length > 0;
  const noData = showTraffic && !data.events && !data.requests && !data.occurrences && !data.opened && !data.recovered;
  const title = { overview: "Historical overview", summary: "Reliability summary",
    incidents: "Incident history", issues: "Recurring issues" }[data.intent];
  return (
    <>
      <section className="card gap-2 border-l-4 border-l-primary p-4">
        <h2 className="card-title">{title}</h2>
        {data.summary && <span className="text-xs text-neutral-foreground">AI-generated summary</span>}
        <p className="break-words text-sm leading-relaxed" role="status">
          {noData ? "No matching telemetry or incidents for this selection. Try another service or date range." : answer(data)}
        </p>
      </section>
      {!noData && showTraffic && (
        <MetricGrid cards={[
          { label: "Eligible requests", value: count(data.requests), icon: Activity },
          { label: "Request success", value: percent(data.success_percent), icon: Target,
            detail: prior?.requests ? comparison(data.success_percent, 100 * (prior.requests - prior.failures) / prior.requests) : undefined },
          { label: "Within 500 ms", value: percent(data.latency_percent), icon: Clock3,
            detail: prior?.requests ? comparison(data.latency_percent, 100 * prior.fast / prior.requests) : undefined },
          { label: "Incidents opened", value: count(data.opened), detail: count(data.recovered) + (data.recovered === 1 ? " recovery" : " recoveries"), icon: Siren },
        ]} />
      )}
      {(traffic || issues || incidents) && (
        <div className="grid items-start gap-4 lg:grid-cols-2 lg:[&>:last-child:nth-child(odd)]:col-span-2">
          {traffic && <Performance data={data} />}
          {issues && data.occurrences > 0 && <IssueDistribution data={data} />}
          {incidents && <Incidents data={data} />}
          {issues && <Issues data={data} />}
        </div>
      )}
    </>
  );
}
