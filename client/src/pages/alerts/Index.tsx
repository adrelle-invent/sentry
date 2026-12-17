import EmptyState from "@/components/EmptyState";
import Loading from "@/components/Loading";
import { useEffect, useState } from "react";
import { RefreshCw, Send } from "lucide-react";
import { api, isDemoMode, type Alert } from "@/lib/api";
import PageHeader from "@/components/PageHeader";
import PersonalAlerts from "./PersonalAlerts";

export default function AlertsList() {
  const [alerts, setAlerts] = useState<Alert[]>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    api
      .getAlerts()
      .then((data) => {
        if (active) {
          setAlerts(data);
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Alerts"
        description={
          isDemoMode
            ? "Sample delivery history."
            : "Review notifications and choose how to receive them."
        }
      />
      {!isDemoMode && <PersonalAlerts />}
      <section className="card">
        <header className="card-header">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="card-title">Shared issue delivery</h2>
            <button
              className="button button-outline button-sm"
              onClick={() => setRevision((n) => n + 1)}
            >
              <RefreshCw size={14} />
              Refresh
            </button>
          </div>
          {!isDemoMode && (
            <p className="card-description">
              Fatal issues, regressions and issues reaching ten occurrences.
              Published means the channel accepted the alert.
            </p>
          )}
        </header>
        <div className="card-content divide-y divide-border">
          {failed && (
            <p className="form-error" role="alert">
              Unable to refresh delivery history.
            </p>
          )}
          {!failed && !alerts && <Loading label="Loading delivery history…" variant="inline" />}
          {!failed && alerts?.length === 0 && (
            <EmptyState icon={Send} title="No deliveries yet">Shared issue alerts will appear here when they are queued.</EmptyState>
          )}
          {alerts?.map((alert) => (
            <article
              key={alert.id}
              className="py-4 flex items-center justify-between gap-3 flex-wrap"
            >
              <div className="space-y-1 min-w-0">
                <h3 className="text-sm font-semibold break-words">
                  {alert.title}
                </h3>
                <p className="card-description">{alert.description}</p>
                <p className="text-xs text-neutral-foreground">
                  {new Date(alert.timestamp).toLocaleString()} ·{" "}
                  {alert.severity}
                </p>
              </div>
              <span
                className={`badge ${alert.status === "failed" ? "badge-danger" : alert.status === "published" ? "badge-success" : "badge-warning"}`}
              >
                {alert.status}
              </span>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
