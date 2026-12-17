import { useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { Dialog } from "radix-ui";
import {
  Bell,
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
  { to: routes.dashboard.path, label: "Dashboard", Icon: LayoutDashboard },
  { to: routes.events.path, label: "Event explorer", Icon: ScrollText },
  { to: routes.issues.path, label: "Issues", Icon: TriangleAlert },
  { to: routes.incidents.path, label: "Incidents", Icon: Siren },
  { to: routes.alerts.path, label: "Alerts", Icon: Bell },
  { to: routes.reports.path, label: "Reports", Icon: FileText },
  { to: routes.settings.path, label: "Settings", Icon: Settings },
];

function Navigation({ close }: { close?: () => void }) {
  const user = useSession();
  return (
    <nav aria-label="Workspace" className="sidebar-content">
      <ul className="sidebar-menu">
        {navigation
          .filter(({ to }) => to !== routes.settings.path || canManage(user))
          .map(({ to, label, Icon }) => (
            <li key={to}>
              <NavLink
                to={to}
                onClick={close}
                className={({ isActive }) =>
                  `sidebar-item${isActive ? " active" : ""}`
                }
              >
                <Icon size={16} aria-hidden="true" />
                {label}
              </NavLink>
            </li>
          ))}
      </ul>
    </nav>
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
  return (
    <div className="app-shell h-dvh">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:z-50 button button-primary"
      >
        Skip to content
      </a>
      <aside className="app-shell-sidebar">
        <div className="sidebar h-dvh md:max-lg:w-48">
          <div className="sidebar-header">
            <AppLogo />
          </div>
          <Navigation />
          <div className="sidebar-footer text-xs text-neutral-foreground">
            Application reliability
          </div>
        </div>
      </aside>
      <div className="app-shell-main">
        <header className="app-shell-header bg-card gap-2 shrink-0 max-md:px-3">
          <MobileMenu />
          <span className="md:hidden">
            <AppLogo />
          </span>
          <span className="hidden md:inline text-sm font-medium text-neutral-foreground">
            Workspace
          </span>
          <div className="ml-auto flex items-center gap-2 min-w-0">
            {isDemoMode && <span className="badge badge-warning">Demo</span>}
            {user && (
              <span className="hidden sm:block text-sm truncate">
                {user.email} · {user.role}
              </span>
            )}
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
