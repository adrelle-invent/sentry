import { Link } from "react-router-dom";
import { routes } from "@/routes/manifest";

export default function AppLogo() {
  return (
    <Link to={routes.home.path} aria-label="AD. Sentry home"
      className="inline-flex shrink-0 items-center gap-2 text-lg font-semibold tracking-tight">
      <img src={import.meta.env.BASE_URL + "favicon/favicon.svg"} width="30" height="30" alt="" />
      AD. Sentry
    </Link>
  );
}
