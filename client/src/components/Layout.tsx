import { useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { Dialog } from "radix-ui";
import {
  Bell,
  PanelLeft,
  ChevronRight,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  ScrollText,
  Settings,
  Siren,
  TriangleAlert,
  X,
} from "lucide-react";
import { canManage, useSession } from "@/lib/session";
import { isDemoMode } from "@/lib/api";
import { routes } from "@/routes/manifest";
import AppLogo from "./AppLogo";
import ThemeToggle from "./ThemeToggle";

const navigation = [
  {
    group: "Monitor",
    to: routes.dashboard.path,
    label: "SLO overview",
    Icon: LayoutDashboard,
  },
  {
    group: "Monitor",
    to: routes.incidents.path,
    label: "Incidents",
    Icon: Siren,
  },
  {
    group: "Monitor",
    to: routes.reports.path,
    label: "Reports",
    Icon: FileText,
  },
  {
    group: "Investigate",
    to: routes.issues.path,
    label: "Issues",
    Icon: TriangleAlert,
  },
  {
    group: "Investigate",
    to: routes.events.path,
    label: "Event explorer",
    Icon: ScrollText,
  },
  { group: "Workspace", to: routes.alerts.path, label: "Alerts", Icon: Bell },
  {
    group: "Workspace",
    to: routes.settings.path,
    label: "Settings",
    Icon: Settings,
  },
];

function Navigation({
  close,
  compact = false,
}: {
  close?: () => void;
  compact?: boolean;
}) {
  const user = useSession();
  return (
    <>
      <nav aria-label="Workspace" className="sidebar-content space-y-6">
        {["Monitor", "Investigate", "Workspace"].map((group) => (
          <div key={group}>
            <h2
              className={
                compact
                  ? "sr-only"
                  : "px-3 mb-2 text-[11px] uppercase tracking-wider font-semibold text-neutral-foreground"
              }
            >
              {group}
            </h2>
            <ul className="sidebar-menu">
              {navigation
                .filter(
                  (item) =>
                    item.group === group &&
                    (item.to !== routes.settings.path || canManage(user)),
                )
                .map(({ to, label, Icon }) => (
                  <li key={to}>
                    <NavLink
                      to={to}
                      onClick={close}
                      title={compact ? label : undefined}
                      className={({ isActive }) =>
                        `sidebar-item text-sm py-2.5 ${compact ? "justify-center px-0" : ""} ${isActive ? "active" : ""}`
                      }
                    >
                      <Icon size={17} aria-hidden="true" />
                      <span className={compact ? "sr-only" : ""}>{label}</span>
                    </NavLink>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </nav>
      {user && (
        <div
          className="sidebar-footer flex gap-3 items-center"
          title={user.email}
        >
          <span className="size-8 rounded-full shrink-0 bg-primary/10 text-primary grid place-items-center text-sm font-semibold uppercase">
            {user.email.charAt(0)}
          </span>
          {!compact && (
            <div className="min-w-0">
              <p className="text-sm font-medium truncate">{user.email}</p>
              <span className="text-xs capitalize text-neutral-foreground">
                {user.role}
              </span>
            </div>
          )}
        </div>
      )}
    </>
  );
}

function MobileMenu() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger
        className="button button-ghost button-icon md:hidden"
        aria-label="Open navigation"
      >
        <Menu size={20} />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className="sidebar fixed inset-y-0 left-0 z-50 max-w-full h-dvh"
          aria-describedby={undefined}
        >
          <div className="sidebar-header">
            <Dialog.Title className="font-semibold">Workspace</Dialog.Title>
            <Dialog.Close
              className="button button-ghost button-icon"
              aria-label="Close navigation"
            >
              <X size={18} />
            </Dialog.Close>
          </div>
          <Navigation close={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default function Layout() {
  const user = useSession();
  const location = useLocation();
  const current = navigation.find((item) => item.to === location.pathname);
  const [compact, setCompact] = useState(false);
  return (
    <div className="app-shell h-dvh">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:z-50 button button-primary"
      >
        Skip to content
      </a>
      <aside className="app-shell-sidebar">
        <div
          className={`sidebar h-dvh motion-reduce:transition-none ${compact ? "sidebar-compact" : "md:max-lg:w-52 lg:w-60"}`}
        >
          <div className="sidebar-header">
            {compact ? (
              <Link to={routes.home.path} aria-label="AD. Sentry home">
                <img
                  width="30"
                  height="30"
                  alt=""
                  src={import.meta.env.BASE_URL + "favicon/favicon.svg"}
                />
              </Link>
            ) : (
              <AppLogo />
            )}
          </div>
          <Navigation compact={compact} />
        </div>
      </aside>
      <div className="app-shell-main">
        <header className="app-shell-header bg-card gap-2 shrink-0 max-md:px-3">
          <MobileMenu />
          <span className="md:hidden">
            <AppLogo />
          </span>
          <div className="hidden md:flex gap-3 items-center text-sm">
            <button
              className="button button-ghost button-icon"
              aria-expanded={!compact}
              aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
              onClick={() => setCompact(!compact)}
            >
              <PanelLeft size={17} />
            </button>
            <span className="text-neutral-foreground">{current?.group}</span>
            <ChevronRight size={14} className="text-neutral-foreground" />
            <span className="font-medium">{current?.label}</span>
          </div>
          <div className="ml-auto flex items-center gap-2 min-w-0">
            {isDemoMode && <span className="badge badge-warning">Demo</span>}
            <Link
              className="button button-ghost button-icon max-sm:hidden"
              to={routes.alerts.path}
              aria-label="View alerts"
            >
              <Bell size={17} />
            </Link>
            <ThemeToggle />
            {user && (
              <button
                className="button button-outline button-sm"
                aria-label="Sign out"
                onClick={() => {
                  sessionStorage.removeItem("access_token");
                  window.location.replace(import.meta.env.BASE_URL + "login");
                }}
              >
                <LogOut size={15} />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            )}
          </div>
        </header>
        <main
          className="app-shell-content max-sm:p-4"
          id="main-content"
          tabIndex={-1}
          key={location.pathname}
        >
          <div className="mx-auto max-w-7xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
