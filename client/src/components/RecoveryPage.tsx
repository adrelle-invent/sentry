import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { routes } from "@/routes/manifest";
import PublicShell from "./PublicShell";

type Props = {
  icon: LucideIcon;
  label: string;
  title: string;
  children: ReactNode;
  retry?: () => void;
  retryLabel?: string;
};

export default function RecoveryPage({
  icon: Icon, label, title, children, retry, retryLabel = "Retry",
}: Props) {
  const signedIn = !retry && Boolean(sessionStorage.getItem("access_token"));
  const destination = signedIn ? routes.dashboard.path : routes.login.path;
  return (
    <PublicShell>
      <div className="flex flex-1 items-center justify-center px-4 py-10">
        <section aria-labelledby="recovery-title" className="card w-full max-w-md gap-6 p-6 sm:p-8">
          <div className="flex items-center gap-3">
            <span className="rounded-lg bg-muted p-2.5 text-foreground">
              <Icon size={22} aria-hidden="true" />
            </span>
            <span className="text-xs font-semibold uppercase tracking-wider text-neutral-foreground">
              {label}
            </span>
          </div>
          <div className="space-y-2" role={retry ? "alert" : undefined}>
            <h1 id="recovery-title" className="text-2xl font-semibold tracking-tight">{title}</h1>
            <p className="text-sm leading-relaxed text-neutral-foreground">{children}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {retry ? (
              <button type="button" className="button button-primary" onClick={retry}>
                {retryLabel}
              </button>
            ) : (
              <Link className="button button-primary" to={destination}>
                {signedIn ? "Go to dashboard" : "Sign in"}
              </Link>
            )}
            <Link className="button button-outline" to={routes.home.path}>Back to home</Link>
          </div>
        </section>
      </div>
    </PublicShell>
  );
}
