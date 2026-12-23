import { ArrowUpRight, CircleAlert, CircleCheck, RotateCcw, TriangleAlert } from "lucide-react";
import { Link } from "react-router-dom";
import { routes } from "@/routes/manifest";
import type { InboxState } from "@/lib/useInbox";

const kinds = {
  degradation: { icon: TriangleAlert, label: "Incident", color: "text-danger" },
  recovery: { icon: CircleCheck, label: "Recovery", color: "text-success" },
  new_issue: { icon: CircleAlert, label: "New issue", color: "text-danger" },
  regression: { icon: RotateCcw, label: "Regression", color: "text-warning" },
};

export default function NotificationList({ state, onNavigate }: {
  state: InboxState;
  onNavigate?: () => void;
}) {
  const { inbox, markRead, saving, readError } = state;
  if (!inbox) return null;
  return (
    <>
      {inbox.unread_count > 0 && (
        <div className="flex items-center justify-between px-4 py-2 text-xs">
          <span>{inbox.unread_count} unread</span>
          <button className="font-medium text-primary hover:underline" disabled={saving}
            onClick={() => markRead()}>Mark all as read</button>
        </div>
      )}
      {readError && <p role="alert" className="p-3 text-sm text-danger">Couldn’t mark as read. Try again.</p>}
      {inbox.items.map((item) => {
        const { icon: Icon, label, color } = kinds[item.kind];
        const issue = item.kind === "regression" || item.kind === "new_issue";
        const action = issue
          ? (item.issue_id ? "View issue" : "View issues")
          : (item.incident_id ? "View incident" : "View incidents");
        const to = issue
          ? routes.issues.path + (item.issue_id ? "?id=" + item.issue_id : "")
          : routes.incidents.path + (item.incident_id ? "?incident_id=" + item.incident_id + "#" + item.incident_id : "");
        function read() {
          if (!item.read_at) void markRead(item.id);
        }
        return (
          <div key={item.id} className="relative hover:bg-muted focus-within:bg-muted">
            <button type="button" disabled={!!item.read_at} onClick={read}
              title={item.read_at ? undefined : "Mark as read"}
              className="flex w-full items-start gap-3 py-3 pl-4 pr-14 text-left disabled:cursor-default">
              <Icon size={16} className={"mt-0.5 shrink-0 " + color} aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2 text-xs">
                  {!item.read_at && <span className="size-2 rounded-full bg-primary"><span className="sr-only">Unread</span></span>}
                  <span className="font-semibold">{label}</span>
                  <time className="text-neutral-foreground" dateTime={item.created_at}>
                    {new Date(item.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                  </time>
                </span>
                <span className="mt-1 block break-words text-sm">{item.message}</span>
              </span>
            </button>
            <Link to={to} title={action} aria-label={action + ": " + item.message}
              onClick={() => {
                read();
                onNavigate?.();
              }}
              className="absolute right-2 top-1/2 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-md text-neutral-foreground hover:text-primary focus-visible:ring-2 focus-visible:ring-primary">
              <ArrowUpRight size={17} aria-hidden="true" />
            </Link>
          </div>
        );
      })}
    </>
  );
}
