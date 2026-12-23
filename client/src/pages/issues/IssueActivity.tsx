import { History } from "lucide-react";
import Loading from "@/components/Loading";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, type AuditIssue, type IssueHistory } from "@/lib/api";
import { routes } from "@/routes/manifest";

const labels = {
  resolve: "Resolved",
  reopen: "Reopened",
  undo: "Resolution undone",
  regression: "Regression detected",
};

export function StatusBadge({ issue }: { issue: Pick<AuditIssue, "status" | "is_regression"> }) {
  const resolved = issue.status === "resolved";
  const style = resolved ? "badge-success" : issue.is_regression ? "badge-warning" : "badge-neutral";
  return (
    <span className={`badge ${style}`}>
      {resolved ? "Resolved" : issue.is_regression ? "Open · Regression" : "Open"}
    </span>
  );
}

export function Timeline({ history, onEnd }: { history: IssueHistory; onEnd?: () => void }) {
  const end = useRef<HTMLLIElement>(null);

  useEffect(() => {
    const target = end.current;
    if (!target || !onEnd) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      onEnd();
    }, { root: target.parentElement, rootMargin: "0px 0px 32px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [onEnd]);


  return (
    <ol
      aria-label="Resolution timeline"
      tabIndex={0}
      className="max-h-[320px] overflow-y-auto divide-y divide-border pr-2 text-sm"
    >
      {history.items.map((item) => (
        <li key={item.version} className="py-3 space-y-1">
          <div className="flex flex-wrap gap-2 items-center">
            <strong>{labels[item.action]}</strong>
            <span>{item.actor || "System"}</span>
            <time className="text-xs text-neutral-foreground ml-auto" dateTime={item.created_at}>
              {new Date(item.created_at).toLocaleString()}
            </time>
          </div>
          {item.note && <p className="whitespace-pre-wrap break-words">{item.note}</p>}
        </li>
      ))}
      {history.has_more ? (
        <li ref={end} aria-hidden="true" className="h-px" />
      ) : (
        <li className="py-2 flex flex-wrap gap-2 items-center">
          First occurrence
          <time className="text-xs text-neutral-foreground ml-auto" dateTime={history.first_seen_at}>
            {new Date(history.first_seen_at).toLocaleString()}
          </time>
        </li>
      )}
    </ol>
  );
}

export interface UndoTarget {
  issue: AuditIssue;
  version: number;
  until: string;
}

export function UndoNotice({ target, onClose, onUndo }: {
  target: UndoTarget;
  onClose: () => void;
  onUndo: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (busy || error) return;
    const timer = window.setTimeout(onClose, Math.max(0, Date.parse(target.until) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [target, busy, error, onClose]);

  async function undo() {
    setBusy(true);
    try {
      await api.changeIssue(target.issue.id, "undo", target.version);
      onUndo();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not undo resolution.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="status" className="card fixed bottom-5 right-5 z-50 max-w-[90vw] p-4 shadow-lg">
      <div className="flex gap-3 items-center text-sm">
        <span className="truncate max-w-sm">{error || `Resolved · ${target.issue.title}`}</span>
        <button className="button button-outline button-sm" disabled={busy} onClick={error ? onClose : undo}>
          {error ? "Dismiss" : "Undo"}
        </button>
      </div>
    </div>
  );
}

export default function IssueActivity({ issue, onChanged }: {
  issue: AuditIssue;
  onChanged: (issue: AuditIssue, history: IssueHistory) => void;
}) {
  const [history, setHistory] = useState<IssueHistory>();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState("");
  const busy = saving || loadingOlder;
  const [error, setError] = useState("");
  const signedIn = !!sessionStorage.getItem("access_token");

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    api.getIssueHistory(issue.id).then((data) => {
      if (active) setHistory(data);
    }).catch((err) => {
      if (active) setError(err.message);
    });
    return () => { active = false; };
  }, [issue.id, signedIn]);

  if (!signedIn) return (
    <Link className="text-sm underline" to={routes.login.path}>Sign in to view resolution history</Link>
  );

  async function loadOlder() {
    if (!history || busy) return;
    setOlderError("");
    setLoadingOlder(true);
    try {
      const older = await api.getIssueHistory(issue.id, history.items.at(-1)?.version);
      if (older.version !== history.version) throw new Error("Issue changed. Refresh to see the latest activity.");
      setHistory({ ...history, items: [...history.items, ...older.items], has_more: older.has_more });
    } catch (err) {
      setOlderError(err instanceof Error ? err.message : "Could not load earlier activity.");
    } finally {
      setLoadingOlder(false);
    }
  }

  async function submit(action: "resolve" | "reopen") {
    if (!history || busy) return;
    setError("");
    setSaving(true);
    try {
      const next = await api.changeIssue(issue.id, action, history.version, action === "resolve" ? note.trim() : undefined);
      setHistory(next);
      setEditing(false);
      setNote("");
      onChanged(issue, next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update this issue.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Issue activity" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-semibold">
          <History size={16} className="text-neutral-foreground" aria-hidden="true" />
          Resolution history
        </h4>
        {history?.can_manage && !editing && (history.status === "open" ? (
          <button className="button button-default button-sm" onClick={() => setEditing(true)}>
            Resolve issue
          </button>
        ) : (
          <button className="button button-outline button-sm" disabled={busy} onClick={() => submit("reopen")}>
            Reopen issue
          </button>
        ))}
      </div>
      {editing && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); submit("resolve"); }}>
          <label htmlFor="resolution" className="form-label">Resolution notes (optional)</label>
          <textarea id="resolution" className="form-input w-full" rows={3} maxLength={2000}
            placeholder="What caused the problem and how did you fix it?"
            value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2 justify-end">
            <button type="button" className="button button-outline button-sm" disabled={busy}
              onClick={() => { setEditing(false); setNote(""); }}>Cancel</button>
            <button className="button button-default button-sm" disabled={busy}>Confirm resolution</button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="form-error">{error}</p>}
      {!history && !error && <Loading label="Loading activity…" variant="inline" />}
      {history && (
        <Timeline history={history} onEnd={busy || olderError ? undefined : loadOlder} />
      )}
      {loadingOlder && <Loading label="Loading earlier activity…" variant="inline" />}
      {olderError && (
        <div role="alert" className="flex items-center gap-2 text-sm">
          {olderError}
          <button className="button button-outline button-sm" disabled={busy} onClick={loadOlder}>
            Retry
          </button>
        </div>
      )}
    </section>
  );
}
