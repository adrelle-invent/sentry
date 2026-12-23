import { startTransition, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowUp, CalendarDays } from "lucide-react";
import { api, type HistoryRequest, type HistoryScope, type Service } from "@/lib/api";
import Loading from "@/components/Loading";
import LoadError from "@/components/LoadError";
import { dates, interpret, iso, shift, validateRange } from "./interpretQuestion";
import HistoryAnswer from "./HistoryAnswer";

function Results({ request }: { request: HistoryRequest }) {
  const { start, end, intent, service_id, query } = request;
  const [data, setData] = useState<Awaited<ReturnType<typeof api.history>>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    api.history({ start, end, intent, service_id, query }).then((response) => {
      if (active) setData(response);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [start, end, intent, service_id, query]);
  if (failed) return <LoadError title="Couldn’t load history" detail="Use Refresh to retry this selection." />;
  if (!data) return (
    <div className="space-y-3">
      <Loading label="Loading history" variant={intent === "search" || intent === "fixes" ? "rows" : "overview"} />
    </div>
  );
  return <HistoryAnswer data={data} />;
}

export default function History({ revision }: { revision: number }) {
  const [params, setParams] = useSearchParams();
  const today = iso(new Date());
  const year = params.get("year");
  const initial = year && /^[12]\d{3}$/.test(year) && year <= today.slice(0, 4)
    ? { start: year + "-01-01", end: year === today.slice(0, 4) ? today : year + "-12-31" }
    : { start: shift(today, -29), end: today };
  const scope = {
    start: params.get("start") || initial.start,
    end: params.get("end") || initial.end,
    service_id: params.get("service_id") || undefined,
  };
  const [question, setQuestion] = useState("");
  const [submitted, setSubmitted] = useState<HistoryRequest>();
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [services, setServices] = useState<Service[]>();
  const [serviceError, setServiceError] = useState(false);
  useEffect(() => {
    let active = true;
    api.listServices().then((items) => {
      if (active) { setServices(items); setServiceError(false); }
    }).catch(() => { if (active) setServiceError(true); });
    return () => { active = false; };
  }, [revision]);

  function apply(next: HistoryRequest, value: string) {
    validateRange(next.start, next.end, today);
    const url = new URLSearchParams(params);
    url.delete("year");
    url.set("start", next.start);
    url.set("end", next.end);
    if (next.service_id) url.set("service_id", next.service_id);
    else url.delete("service_id");
    // Commit the intent and router scope together to avoid an interim overview fetch.
    startTransition(() => {
      setSubmitted(next);
      setParams(url);
    });
    setQuestion(value);
    setError("");
    setEditing(false);
  }

  function attempt(action: () => void) {
    try { action(); } catch (e) {
      setError(e instanceof Error ? e.message : "Check the selected dates.");
    }
  }

  const matches = submitted && submitted.start === scope.start && submitted.end === scope.end
    && submitted.service_id === scope.service_id;
  const request: HistoryRequest = matches ? submitted : { ...scope, intent: "overview" };
  function filter(next: HistoryScope) {
    attempt(() => apply({ ...request, ...next }, question));
  }
  function ask(value: string) {
    setQuestion(value);
    attempt(() => apply(interpret(value.trim(), scope, services ?? [], today), value));
  }

  let invalid = "";
  try { validateRange(scope.start, scope.end, today); }
  catch (e) { invalid = (e as Error).message; }

  return (
    <>
      <section className="card gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <label className="card-title mr-auto" htmlFor="history-question">Ask about reliability</label>
          <div className="min-w-0 w-full sm:w-52">
            <select className="form-select truncate" aria-label="Service" value={scope.service_id ?? ""}
              onChange={(e) => filter({ ...scope, service_id: e.target.value || undefined })}>
              <option value="">All services</option>
              {scope.service_id && !services?.some((s) => s.id === scope.service_id) &&
                <option value={scope.service_id}>{services ? "Unknown service" : "Selected service"}</option>}
              {services?.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.environment}</option>)}
            </select>
          </div>
          <button className="button button-outline w-full sm:w-auto" aria-expanded={editing} onClick={() => setEditing(!editing)}>
            <CalendarDays size={15} aria-hidden="true" /> {scope.start} – {scope.end} UTC
          </button>
        </div>
        {editing && (
          <div className="space-y-3 rounded-md bg-muted/50 p-3">
            <div className="flex flex-wrap gap-2">
              {["Last 7 days", "Last 30 days", "Last month", "This year"].map((preset) => (
                <button key={preset} className="button button-outline button-sm" onClick={() => {
                  const { start, end } = dates(preset, scope, today);
                  filter({ ...scope, start, end });
                }}>{preset}</button>
              ))}
            </div>
            <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              filter({ ...scope, start: String(fields.get("start")), end: String(fields.get("end")) });
            }}>
              <label className="form-group">From
                <input className="form-input" type="date" name="start" defaultValue={scope.start} max={today} required />
              </label>
              <label className="form-group">Through
                <input className="form-input" type="date" name="end" defaultValue={scope.end} max={today} required />
              </label>
              <button className="button button-primary">Apply dates</button>
              <span className="self-center text-xs text-neutral-foreground">Up to one year · UTC</span>
            </form>
          </div>
        )}
        <form className="space-y-2" onSubmit={(event) => {
          event.preventDefault();
          ask(question);
        }}>
          <div className="flex items-center gap-2">
            <input
              id="history-question"
              className="form-input min-w-0 flex-1"
              value={question}
              placeholder="Summarize reliability in the last 7 days"
              onChange={(e) => { setQuestion(e.target.value); setError(""); }}
              maxLength={500}
            />
            <button className="button button-primary" disabled={!services || question.trim().length < 2}>
              Ask <ArrowUp size={15} aria-hidden="true" />
            </button>
            {(question || request.intent !== "overview" || invalid) && (
              <button type="button" className="button button-ghost" onClick={() =>
                apply({ intent: "overview", start: shift(today, -29), end: today, service_id: scope.service_id }, "")
              }>Clear</button>
            )}
          </div>
          <div className="flex flex-wrap gap-x-1 gap-y-1">
            {["Summarize last week", "Most frequent issues", "Previous fixes", "Incidents last month"].map((prompt) => (
              <button type="button" key={prompt} className="button button-ghost button-sm text-neutral-foreground"
                onClick={() => ask(prompt)}>{prompt}</button>
            ))}
          </div>
        </form>
        {serviceError && <LoadError title="Couldn’t load services" detail="Refresh to retry." />}
        {(error || invalid) && <p role="alert" className="form-error">{error || invalid}{error && !invalid && " Showing the previous results."}</p>}
      </section>
      {!invalid && <Results key={JSON.stringify([request, revision])} request={request} />}
    </>
  );
}
