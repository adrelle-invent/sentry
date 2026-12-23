import { Link } from "react-router-dom";
import { routes } from "@/routes/manifest";

export default function AppLogo({
  compact = false,
}: { compact?: boolean } = {}) {
  return (
    <Link
      to={routes.home.path}
      aria-label="AD. Sentry home"
      className="text-lg font-bold tracking-tighter text-foreground"
    >
      AD<span className="text-primary">.</span>
      {!compact && <span className="ml-1">Sentry</span>}
    </Link>
  );
}
