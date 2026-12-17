import { useState } from "react";
import { Link } from "react-router-dom";
import AppLogo from "@/components/AppLogo";
import { api, isDemoMode } from "@/lib/api";
import { routes } from "@/routes/manifest";

export default function VerifyEmail() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token"));
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState("");
  async function confirm() {
    if (!token || busy || isDemoMode) return;
    setBusy(true);
    try {
      await api.verifyEmail(token);
      window.history.replaceState(window.history.state, "", window.location.pathname);
      setVerified(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify email.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="min-h-screen bg-background flex flex-col items-center justify-center gap-6 p-4">
      <AppLogo />
      <section className="card max-w-md w-full">
        <header className="card-header">
          <h1 className="card-title">{verified ? "Email verified" : "Verify email"}</h1>
        </header>
        <div className="card-content space-y-4">
          {verified ? <p role="status">Your account is ready. Sign in to continue.</p>
            : !token || isDemoMode ? <p>Open a valid verification link from the API log.</p>
            : <>
              <p>Confirm the email address associated with this verification link.</p>
              <button className="button button-default" disabled={busy} onClick={confirm}>
                {busy ? "Verifying…" : "Verify email"}
              </button>
            </>}
          {!verified && error && <p role="alert" className="form-error">{error}</p>}
          <Link className="button button-outline" to={routes.login.path}>Sign in</Link>
        </div>
      </section>
    </main>
  );
}
