import { useState } from "react";
import { Link } from "react-router-dom";
import { Popover } from "radix-ui";
import { ArrowRight, Bell, X } from "lucide-react";
import { routes } from "@/routes/manifest";
import NotificationList from "./NotificationList";
import type { InboxState } from "@/lib/useInbox";
import EmptyState from "./EmptyState";
import Loading from "./Loading";
import LoadError from "./LoadError";

export default function NotificationBell({ state }: { state: InboxState }) {
  const { inbox, failed, retry } = state;
  const [open, setOpen] = useState(false);
  const count = inbox?.unread_count ?? 0;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={count ? "Notifications, " + count + " unread" : "Notifications"}
          className="button button-ghost button-icon relative overflow-visible data-[state=open]:bg-muted"
        >
          <Bell size={18} aria-hidden="true" />
          {count > 0 && (
            <span aria-hidden="true" className="absolute -right-1 -top-1 min-w-4 rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground ring-2 ring-card">
              {count > 99 ? "99+" : count}
            </span>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label="Recent notifications"
          align="end"
          sideOffset={10}
          collisionPadding={12}
          className="card z-50 flex max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[min(24rem,calc(100vw-1.5rem))] flex-col gap-0 overflow-hidden bg-card p-0 text-foreground shadow-lg"
        >
          <div className="flex items-center justify-between border-b px-4 py-2">
            <h2 className="card-title">Notifications</h2>
            <Popover.Close aria-label="Close notifications" className="button button-ghost button-icon">
              <X size={16} aria-hidden="true" />
            </Popover.Close>
          </div>
          <div className="min-h-0 overflow-y-auto divide-y divide-border">
            {failed && <LoadError title="Couldn’t refresh notifications" retry={retry} />}
            {!failed && !inbox && <Loading label="Loading notifications…" variant="inline" />}
            {!failed && inbox?.items.length === 0 && (
              <EmptyState icon={Bell} title="No notifications yet">
                Incident and issue updates will appear here.
              </EmptyState>
            )}
            <NotificationList state={state} onNavigate={() => setOpen(false)} />
          </div>
          <Popover.Close asChild>
            <Link className="flex items-center justify-center gap-2 border-t p-3 text-sm font-medium hover:underline" to={routes.alerts.path}>
              View all alerts <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </Popover.Close>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
