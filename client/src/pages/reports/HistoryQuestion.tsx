import { useState } from "react";
import { Link } from "react-router-dom";
import { api, type AnnualReport, type HistoryResults } from "@/lib/api";
import { routes } from "@/routes/manifest";
import { interpret } from "./interpretQuestion";

export default function HistoryQuestion({ data, service }: { data: AnnualReport; service: string }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [results, setResults] = useState<HistoryResults>();
  const [busy, setBusy] = useState(false);

  async function ask(value: string) {
    setQuestion(value);
    setResults(undefined);
    const request = interpret(value.trim(), data);
    if (request.query === undefined) {
      setAnswer(request.answer);
      return;
    }
    setAnswer("");
    setBusy(true);
    try {
      const result = await api.searchHistory(request.query, data.year, service);
      setResults(result);
      setAnswer(result.items.length
        ? `Matching issues in ${data.year} with their latest recorded fixes, when available.`
        : `No matching issues found for this selection in ${data.year}.`);
    } catch {
      setAnswer("Could not search issue history. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-4 gap-3 text-sm">
      <h2 className="card-title">Ask about {data.year}</h2>
      <p className="card-description">Search for issues and fixes within the selected service scope, or choose a question about the annual totals.</p>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => {
        e.preventDefault();
        void ask(question);
      }}>
        <input className="form-input min-w-0 flex-1" aria-label="History question"
          placeholder="Have we seen payment gateway timeouts before?"
          value={question} disabled={busy} maxLength={500}
          onChange={(e) => {
            setQuestion(e.target.value);
            setAnswer("");
            setResults(undefined);
          }} />
        <button className="button button-primary" disabled={busy || question.trim().length < 2}>
          {busy ? "Searching…" : "Ask"}
        </button>
      </form>
      <div className="flex flex-wrap gap-2">
        {["How many incidents opened?", "Most frequent issues", "Summarize reliability"].map((prompt) => (
          <button key={prompt} disabled={busy} onClick={() => void ask(prompt)}
            className="button button-outline button-sm">{prompt}</button>
        ))}
      </div>
      {answer && <p role="status">{answer}</p>}
      {results && (
        <div className="divide-y divide-border">
          <p className="pb-2 text-xs text-neutral-foreground">
            {results.mode === "hybrid" ? "Keyword and semantic search"
              : results.mode === "keyword_fallback" ? "Semantic search unavailable. Showing keyword matches."
              : "Keyword search · Semantic search is disabled"}
          </p>
          {results.items.map((item) => (
            <div className="space-y-1 py-3" key={item.id}>
              <Link className="font-medium underline underline-offset-4" to={routes.issues.path + "?" +
                new URLSearchParams({ service_id: item.service_id, id: item.id })}>
                {item.service} · {item.title}
              </Link>
              <p className="card-description">Current status · {item.status}</p>
              {item.note && item.created_at && (
                <p className="break-words">Resolution · {new Date(item.created_at).toLocaleDateString()} — {item.note}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
