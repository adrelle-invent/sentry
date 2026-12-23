import LoadError from "@/components/LoadError";
import { useSearchParams } from "react-router-dom";
import HistoryQuestion from "./HistoryQuestion";
import Loading from "@/components/Loading";
import { useEffect, useState } from "react";
import { api, type AnnualReport } from "@/lib/api";

function percent(value: number | null) {
  return value === null ? "No eligible requests" : value.toFixed(3) + "%";
}

export function AnnualSummary({ data }: { data: AnnualReport }) {
  const count = (n: number) => n.toLocaleString();
  return (
    <section className="space-y-4 text-sm" aria-label={`Annual summary for ${data.year}`}>
      <p>
        In {data.year} UTC, {count(data.issue_count)} distinct {data.issue_count === 1 ? "issue" : "issues"} accounted for{" "}
        {count(data.occurrences)} {data.occurrences === 1 ? "occurrence" : "occurrences"}. {count(data.opened)} {data.opened === 1 ? "incident" : "incidents"} opened and{" "}
        {count(data.recovered)} recovered during the year.
      </p>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Eligible requests", count(data.requests)],
          ["Server failures", count(data.failures)],
          ["Success", percent(data.success_percent)],
          ["Within 500 ms", percent(data.latency_percent)],
        ].map(([label, value]) => (
          <div key={label} className="card-well">
            <dt className="card-description">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {data.issues.length > 0 && (
        <div tabIndex={0} className="table-container overflow-x-auto">
          <table className="table">
            <caption className="text-left font-semibold pb-2">Most frequent issues in {data.year}</caption>
            <thead><tr><th>Service</th><th>Issue</th><th>Current status</th><th>Occurrences</th></tr></thead>
            <tbody>
              {data.issues.map((item) => (
                <tr key={item.id}>
                  <td>{item.service}</td>
                  <td className="break-words">{item.title}</td>
                  <td>{item.status}</td>
                  <td className="table-numeric">{count(item.occurrences)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function YearResult({ year, service }: { year: number; service: string }) {
  const [data, setData] = useState<AnnualReport>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    api.annualReport(year, service).then((result) => {
      if (active) setData(result);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [year, service]);
  if (failed) return <LoadError title="Couldn’t load annual history" detail="Use Refresh to retry with the same year and service." />;
  if (!data) return <Loading label="Loading year…" variant="inline" />;
  return (
    <>
      <HistoryQuestion data={data} service={service} />
      <div className="card p-4"><AnnualSummary data={data} /></div>
    </>
  );
}

export default function AnnualHistory({ service, revision }: { service: string; revision: number }) {
  const current = new Date().getUTCFullYear();
  const [params, setParams] = useSearchParams();
  const selected = Number(params.get("year"));
  const year = Number.isInteger(selected) && selected > 0 && selected <= current
    ? selected : current;
  return (
    <>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
        e.preventDefault();
        const next = new URLSearchParams(params);
        next.set("year", String(new FormData(e.currentTarget).get("year")));
        setParams(next);
      }}>
        <label className="form-group">
          <span className="form-label">Calendar year (UTC)</span>
          <input key={year} type="number" className="form-input" name="year"
            min={1} max={current} required defaultValue={year} />
        </label>
        <button className="button button-outline">Show year</button>
      </form>
      <YearResult key={`${year}:${service}:${revision}`} year={year} service={service} />
    </>
  );
}
