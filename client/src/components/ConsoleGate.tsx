import Loading from "@/components/Loading";
import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation, matchPath } from "react-router-dom";
import { api, isDemoMode, type SessionUser } from "@/lib/api";
import {
  SessionContext,
  UpdateSessionContext,
  sessionDeadline,
} from "@/lib/session";
import { routes } from "@/routes/manifest";

export default function ConsoleGate({ children }: { children: ReactNode }) {
  const location = useLocation();
  const [user, setUser] = useState<SessionUser>();
  const [expired, setExpired] = useState(false);
  const [failed, setFailed] = useState(false);
  const token = sessionStorage.getItem("access_token");

  useEffect(() => {
    if (!token || isDemoMode) return;
    let active = true;
    function expire() {
      if (token === sessionStorage.getItem("access_token"))
        sessionStorage.removeItem("access_token");
      setExpired(true);
    }
    window.addEventListener("session-expired", expire);
    const timer = window.setTimeout(
      expire,
      Math.max(0, sessionDeadline(token) - Date.now()),
    );
    api
      .me()
      .then((account) => {
        if (active) setUser(account);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener("session-expired", expire);
    };
  }, [token]);

  if (isDemoMode)
    return matchPath(routes.settings.path, location.pathname) ? (
      <Navigate to={routes.dashboard.path} replace />
    ) : (
      children
    );
  if (!token || expired)
    return (
      <Navigate
        to={routes.login.path}
        replace
        state={{ expired, from: location.pathname + location.search }}
      />
    );
  if (failed)
    return (
      <div role="alert" className="card-well m-6">
        Could not check your session.{" "}
        <button
          className="button button-outline"
          onClick={() => window.location.reload()}
        >
          Retry
        </button>
      </div>
    );
  if (!user) return <Loading variant="session" label="Checking session…" />;
  return (
    <UpdateSessionContext.Provider value={setUser}>
      <SessionContext.Provider value={user}>{children}</SessionContext.Provider>
    </UpdateSessionContext.Provider>
  );
}
