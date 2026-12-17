import { Link } from "react-router-dom";
import { routes } from "@/routes/manifest";

export default function AppLogo({
  compact = false,
}: { compact?: boolean } = {}) {
  return (
    <Link
      to={routes.home.path}
      aria-label="AD. Sentry home"
      className="inline-flex shrink-0 items-center gap-2 text-lg font-semibold tracking-tight"
    >
      <img
        src={import.meta.env.BASE_URL + "brand/logo.jpg"}
        className="rounded-md"
        width="32"
        height="32"
        alt=""
      />
      {!compact && "Sentry"}
    </Link>
  );
}
