import { ShieldQuestion } from "lucide-react";
import RecoveryPage from "./RecoveryPage";
import Loading from "@/components/Loading";
import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { api, type SessionUser } from "@/lib/api";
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
  const [attempt, setAttempt] = useState(0);
  const token = sessionStorage.getItem("access_token");

  useEffect(() => {
    if (!token) return;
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
  }, [token, attempt]);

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
      <RecoveryPage
        icon={ShieldQuestion}
        label="Session check"
        title="We couldn’t verify your session"
        retry={() => {
          setFailed(false);
          setAttempt((n) => n + 1);
        }}
      >
        Check your connection and try again to continue to your workspace.
      </RecoveryPage>
    );
  if (!user) return <Loading variant="session" label="Checking session…" />;
  return (
    <UpdateSessionContext.Provider value={setUser}>
      <SessionContext.Provider value={user}>{children}</SessionContext.Provider>
    </UpdateSessionContext.Provider>
  );
}
