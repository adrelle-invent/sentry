import NotificationList from "@/components/NotificationList";
import LoadError from "@/components/LoadError";
import EmptyState from "@/components/EmptyState";
import { Bell } from "lucide-react";
import Loading from "@/components/Loading";
import { useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { api, type NotificationKind, type Preferences } from "@/lib/api";
import type { InboxState } from "@/lib/useInbox";
import { routes } from "@/routes/manifest";

const labels = {
  degradation: "Incident opened or escalated",
  recovery: "Incident resolved",
  new_issue: "New issue",
  regression: "Resolved issue returned",
};

export function Channels({ preferences, change }: {
  preferences: Preferences;
  change: (next: Preferences) => void;
}) {
  return (
    <table className="table">
      <thead><tr><th>Event</th><th>In-app</th><th>Email</th></tr></thead>
      <tbody>
        {(Object.keys(labels) as NotificationKind[]).map((kind) => (
          <tr key={kind}>
            <td>{labels[kind]}</td>
            {(["in_app", "email"] as const).map((channel) => (
              <td key={channel}>
                <input type="checkbox" checked={preferences[kind][channel]}
                  aria-label={labels[kind] + (channel === "email" ? " by email" : " in app")}
                  onChange={(event) => change({
                    ...preferences,
                    [kind]: { ...preferences[kind], [channel]: event.target.checked },
                  })} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function PersonalAlerts() {
  const state = useOutletContext<InboxState>();
  const { inbox, setInbox, failed, signedOut } = state;
  const [draft, setDraft] = useState<Preferences>();
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      const preferences = await api.savePreferences(draft);
      setInbox((current) => current && { ...current, preferences });
      setDraft(undefined);
      setFeedback("Preferences saved.");
    } catch {
      setFeedback("Could not save preferences. Try again.");
    } finally {
      setSaving(false);
    }
  }

  if (signedOut) return (
    <div className="card-well">
      <Link to={routes.login.path} state={{ alerts: true }} className="button button-outline">Sign in</Link>
      {" "}to view personal alerts and choose delivery channels.
    </div>
  );
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="card">
        <header className="card-header">
          <h2 className="card-title">Your alerts</h2>
          <p className="card-description">Latest 50 notifications · Updates automatically</p>
        </header>
        <div className="card-content divide-y divide-border">
          {failed && <LoadError title="Couldn’t refresh alerts" detail="Retrying automatically in 30 seconds." />}
          {!inbox && !failed && <Loading label="Loading alerts…" variant="inline" />}
          {inbox?.items.length === 0 && <EmptyState icon={Bell} title="No personal alerts yet">Choose which incident and issue updates to receive in your preferences.</EmptyState>}
          <NotificationList state={state} />
        </div>
      </section>
      {!inbox && !failed && <Loading label="Loading preferences…" />}
      {inbox && (
        <section className="card self-start">
          <header className="card-header">
            <h2 className="card-title">Your delivery preferences</h2>
            {!inbox.email_available && <p className="card-description">
              Email delivery is off until SMTP is configured. You can still save preferences.
            </p>}
          </header>
          <fieldset className="card-content space-y-4" disabled={saving}>
            <Channels preferences={draft ?? inbox.preferences}
              change={(next) => { setDraft(next); setFeedback(""); }} />
            <button className="button button-primary" disabled={!draft || saving}
              onClick={save}>{saving ? "Saving…" : "Save preferences"}</button>
            <p role="status">{feedback}</p>
          </fieldset>
        </section>
      )}
    </div>
  );
}
