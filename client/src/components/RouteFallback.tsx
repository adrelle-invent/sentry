import { Link, useRouteError } from "react-router-dom";
import { routes } from "@/routes/manifest";
import PublicShell from "./PublicShell";

export default function RouteFallback() {
  const error = useRouteError();
  return (
    <PublicShell>
      <section className="m-auto max-w-md space-y-4 p-6 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">
          {error ? "This page couldn’t load" : "Page not found"}
        </h1>
        <p className="text-neutral-foreground">
          {error
            ? "Refresh to try again, or return to the dashboard."
            : "Check the address or return to your workspace."}
        </p>
        <div className="flex justify-center gap-2">
          {error != null && (
            <button
              className="button button-outline"
              onClick={() => window.location.reload()}
            >
              Refresh
            </button>
          )}
          <Link className="button button-primary" to={routes.dashboard.path}>
            Go to dashboard
          </Link>
        </div>
      </section>
    </PublicShell>
  );
}
