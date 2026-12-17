import PublicShell from "@/components/PublicShell";
import Loading from "@/components/Loading";
import RouteFallback from "@/components/RouteFallback";
import ConsoleGate from "@/components/ConsoleGate";
import { lazy, Suspense, useEffect } from "react";
import {
  createBrowserRouter,
  RouterProvider,
  Outlet,
  useLocation,
} from "react-router-dom";
import { routes } from "./manifest";
import Layout from "@/components/Layout";

// Lazy-load page modules
const Dashboard = lazy(() => import("@/pages/dashboard/Index"));
const LogsExplorer = lazy(() => import("@/pages/logs/Index"));
const Incidents = lazy(() => import("@/pages/incidents/Index"));
const IssuesList = lazy(() => import("@/pages/issues/Index"));
const AlertsList = lazy(() => import("@/pages/alerts/Index"));
const ReportsList = lazy(() => import("@/pages/reports/Index"));
const WorkspaceSettings = lazy(() => import("@/pages/settings/Index"));
const Welcome = lazy(() => import("@/pages/welcome/Index"));
const Login = lazy(() => import("@/pages/auth/Login"));
const Recovery = lazy(() => import("@/pages/auth/Recovery"));
const VerifyEmail = lazy(() => import("@/pages/auth/VerifyEmail"));

const LoadingFallback = () => <Loading label="Loading page…" variant="page" />;

const pageTitles: Record<string, string> = {
  [routes.login.path]: "Sign in",
  [routes.events.path]: "Event explorer",
  [routes.reports.path]: "Reliability reports",
};

function RouteRoot() {
  const { pathname } = useLocation();
  useEffect(() => {
    const name = Object.values(routes).find((route) => route.path === pathname);
    const label = name
      ? pageTitles[pathname] ?? (pathname.slice(1).replaceAll("-", " ") || "Application reliability")
      : "Page not found";
    document.title =
      label.charAt(0).toUpperCase() + label.slice(1) + " · AD. Sentry";
    window.scrollTo(0, 0);
  }, [pathname]);
  return <Outlet />;
}

const router = createBrowserRouter(
  [
    {
      element: <RouteRoot />,
      errorElement: <RouteFallback />,
      children: [
        {
          path: routes.welcome.path,
          element: (
            <Suspense
              fallback={
                <PublicShell>
                  <Loading label="Loading page…" variant="welcome" />
                </PublicShell>
              }
            >
              <Welcome />
            </Suspense>
          ),
        },
        {
          path: routes.login.path,
          element: (
            <Suspense
              fallback={
                <PublicShell>
                  <Loading label="Loading page…" variant="auth" />
                </PublicShell>
              }
            >
              <Login />
            </Suspense>
          ),
        },
        ...[routes.resetPassword.path, routes.forgotPassword.path].map(
          (path) => ({
            path,
            element: (
              <Suspense
                fallback={
                  <PublicShell>
                    <Loading label="Loading page…" variant="auth" />
                  </PublicShell>
                }
              >
                <Recovery />
              </Suspense>
            ),
          }),
        ),
        {
          path: routes.verifyEmail.path,
          element: (
            <Suspense
              fallback={
                <PublicShell>
                  <Loading label="Loading page…" variant="auth" />
                </PublicShell>
              }
            >
              <VerifyEmail />
            </Suspense>
          ),
        },
        {
          element: (
            <ConsoleGate>
              <Layout />
            </ConsoleGate>
          ),
          children: [
            {
              path: routes.dashboard.path,
              element: (
                <Suspense fallback={<LoadingFallback />}>
                  <Dashboard />
                </Suspense>
              ),
            },
            {
              path: routes.events.path,
              element: (
                <Suspense fallback={<LoadingFallback />}>
                  <LogsExplorer />
                </Suspense>
              ),
            },
            {
              path: routes.incidents.path,
              element: (
                <Suspense fallback={<LoadingFallback />}>
                  <Incidents />
                </Suspense>
              ),
            },
            {
              path: routes.issues.path,
              element: (
                <Suspense fallback={<LoadingFallback />}>
                  <IssuesList />
                </Suspense>
              ),
            },
            {
              path: routes.alerts.path,
              element: (
                <Suspense fallback={<LoadingFallback />}>
                  <AlertsList />
                </Suspense>
              ),
            },
            {
              path: routes.reports.path,
              element: (
                <Suspense fallback={<LoadingFallback />}>
                  <ReportsList />
                </Suspense>
              ),
            },
            {
              path: routes.settings.path,
              element: (
                <Suspense fallback={<LoadingFallback />}>
                  <WorkspaceSettings />
                </Suspense>
              ),
            },
          ],
        },
        { path: "*", element: <RouteFallback /> },
      ],
    },
  ],
  {
    basename: import.meta.env.BASE_URL,
  },
);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
