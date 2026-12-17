import { useState } from "react";
import { api, type RelatedFix } from "@/lib/api";

export function FixList({ items }: { items: RelatedFix[] }) {
  if (!items.length) return <p>No similar issues with recorded fixes found.</p>;
  return (
    <ol className="divide-y divide-border">
      {items.map((fix) => (
        <li key={fix.id} className="space-y-1 py-3">
          <div className="flex flex-wrap gap-2">
            <strong className="break-words">#{fix.issue_number} · {fix.title}</strong>
            <span className="badge badge-neutral">Currently {fix.status}</span>
          </div>
          <p className="whitespace-pre-wrap break-words">{fix.note}</p>
          <p className="text-xs text-neutral-foreground">
            Resolved <time dateTime={fix.created_at}>{new Date(fix.created_at).toLocaleDateString()}</time>
            {" · "}Cosine similarity {fix.similarity.toFixed(2)}
          </p>
        </li>
      ))}
    </ol>
  );
}

export default function RelatedFixes({ issueId }: { issueId: string }) {
  const [items, setItems] = useState<RelatedFix[]>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function search() {
    setBusy(true);
    setMessage("");
    try {
      const result = await api.relatedFixes(issueId);
      if (result.ready) setItems(result.items);
      else setMessage("This issue has no current embedding. Check back after indexing is enabled and complete.");
    } catch {
      setMessage("Could not load related fixes. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2 border-t border-border pt-3 text-sm">
      <h4 className="text-sm font-semibold">Fixes from similar issues</h4>
      <p className="card-description">Compare prior resolution notes from this service.</p>
      {items ? <FixList items={items} /> : (
        <button className="button button-outline button-sm" disabled={busy} onClick={search}>
          {busy ? "Searching…" : "Find similar fixes"}
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
