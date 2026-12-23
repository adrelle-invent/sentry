import { Activity, Clock3, Siren, Target } from "lucide-react";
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
  return (
    <section className="card gap-3 p-5 text-sm">
      <h2 className="card-title">{data.intent === "fixes" ? "Recorded fixes" : "Matching issues"}</h2>
      <p className="card-description" role="status">
        {data.items.length ? "These issues occurred during the selected period. Each fix is the latest recorded resolution." :
          "No matching issues found. Try different keywords or change the dates."}
      </p>
      {data.mode !== "recorded" && (
        <p className="text-xs text-neutral-foreground">
          {data.mode === "hybrid" ? "Keyword and semantic search"
            : data.mode === "keyword_fallback" ? "Semantic search unavailable. Showing keyword matches."
            : "Keyword search · Semantic search is disabled"}
        </p>
      )}
      {data.items.map((item) => (
        <article key={item.id} className="space-y-2 border-t pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link className="font-medium underline underline-offset-4" to={issueLink(item)}>
              {item.service} · {item.title}
            </Link>
            <span className="badge badge-neutral">{item.status}</span>
          </div>
          {item.root_cause && <p className="break-words"><strong>Root cause</strong> · {item.root_cause}</p>}
          {item.note && item.created_at ? (
            <p className="break-words"><strong>Resolution · {item.created_at.slice(0, 10)}</strong> — {item.note}</p>
          ) : <p className="text-neutral-foreground">No recorded fix.</p>}
        </article>
      ))}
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
  const noData = !data.requests && !data.occurrences && !data.opened && !data.recovered;
  const title = { overview: "Historical overview", summary: "Reliability summary",
    incidents: "Incident history", issues: "Recurring issues" }[data.intent];
  return (
    <>
      <section className="card gap-2 p-5">
        <h2 className="card-title">{title}</h2>
        {data.summary && <span className="text-xs text-neutral-foreground">AI-generated summary</span>}
        <p className="text-sm leading-relaxed" role="status">
          {noData ? "No matching telemetry or incidents for this selection. Try another service or date range." : answer(data)}
        </p>
      </section>
      {!noData && showTraffic && (
        <MetricGrid cards={[
          { label: "Eligible requests", value: count(data.requests), icon: Activity },
          { label: "Request success", value: percent(data.success_percent), icon: Target,
            detail: prior ? comparison(data.success_percent, 100 * (prior.requests - prior.failures) / prior.requests) : undefined },
          { label: "Within 500 ms", value: percent(data.latency_percent), icon: Clock3,
            detail: prior ? comparison(data.latency_percent, 100 * prior.fast / prior.requests) : undefined },
          { label: "Incidents opened", value: count(data.opened), detail: count(data.recovered) + " recoveries", icon: Siren },
        ]} />
      )}
      {showTraffic && data.requests > 0 && data.start !== data.end && <Performance data={data} />}
      {data.intent !== "issues" && data.incidents.length > 0 && (
        <section className="card gap-3 p-5">
          <h2 className="card-title">Recent incident transitions</h2>
          {data.incidents.map((incident) => (
            <Link key={incident.id} className="flex flex-wrap justify-between gap-2 border-t pt-3 text-sm hover:underline"
              to={routes.incidents.path + "?incident_id=" + incident.id + "#" + incident.id}>
              <span className="font-medium">{incident.service} · {incident.objective === "latency" ? "Latency degradation" : "Elevated failure rate"}</span>
              <span className="text-neutral-foreground">
                {incident.severity} · Opened {incident.opened_at.slice(0, 10)}
                {incident.resolved_at && " · Recovered " + incident.resolved_at.slice(0, 10)}
              </span>
            </Link>
          ))}
        </section>
      )}
      {data.issues.length > 0 && (
        <section className="card gap-3 p-5">
          <h2 className="card-title">Most frequent issues</h2>
          <p className="card-description">{count(data.issue_count)} distinct issues · {count(data.occurrences)} occurrences</p>
          {data.issues.map((item) => (
            <Link key={item.id} to={issueLink(item)} className="flex flex-wrap justify-between gap-2 border-t pt-3 text-sm hover:underline">
              <span className="font-medium break-words">{item.service} · {item.title}</span>
              <span className="text-neutral-foreground">{item.status} · {count(item.occurrences)} occurrences</span>
            </Link>
          ))}
        </section>
      )}
    </>
  );
}
