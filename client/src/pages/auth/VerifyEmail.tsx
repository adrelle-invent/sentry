import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { CircleCheck, Mail, MailWarning } from "lucide-react";
import PublicShell from "@/components/PublicShell";
import { api, isDemoMode } from "@/lib/api";
import { ApiError } from "@/lib/http";
import { routes } from "@/routes/manifest";

export default function VerifyEmail() {
  const { hash, state } = useLocation();
  const token = new URLSearchParams(hash.slice(1)).get("token");
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState("");
  const canConfirm = token && !isDemoMode && !invalid && !verified;
  const Icon = verified ? CircleCheck : invalid ? MailWarning : Mail;

  async function confirm() {
    if (!canConfirm || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.verifyEmail(token);
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname,
      );
      setVerified(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === "INVALID_VERIFICATION") {
        setInvalid(true);
        window.history.replaceState(
          window.history.state,
          "",
          window.location.pathname,
        );
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Could not verify email. Try again.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicShell>
      <div className="flex-1 flex items-center justify-center px-4 py-10">
        <section className="card max-w-md w-full">
          <header className="card-header">
            <Icon className="text-primary mb-2" aria-hidden="true" size={24} />
            <h1 className="text-2xl font-semibold tracking-tight">
              {verified
                ? "Email verified"
                : invalid
                  ? "Verification link unavailable"
                  : "Verify email"}
            </h1>
          </header>
          <div className="card-content space-y-4 text-sm">
            {verified ? (
              <p role="status">Your account is ready. Sign in to continue.</p>
            ) : invalid ? (
              <p role="alert">
                This link is invalid, expired, or already used. Sign in to
                continue or request a fresh link.
              </p>
            ) : isDemoMode ? (
              <p>Email verification is unavailable in demo mode.</p>
            ) : !token ? (
              <>
                <p>
                  Open the link in your AD. Sentry verification email to confirm
                  your address. Links expire after 30 minutes.
                </p>
                <p className="card-description">
                  Need a new link? Sign in again to request one. If you don’t
                  have access to the email, contact your workspace
                  administrator.
                </p>
              </>
            ) : (
              <>
                <p>
                  Confirm your email address to access your AD. Sentry
                  workspace.
                </p>
                <button
                  className="button button-primary w-full"
                  disabled={busy}
                  onClick={confirm}
                >
                  {busy ? "Verifying…" : "Verify email"}
                </button>
              </>
            )}
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            <Link
              className={`button w-full ${canConfirm ? "button-outline" : "button-primary"}`}
              to={routes.login.path}
              state={{ from: state?.from }}
            >
              Sign in
            </Link>
          </div>
        </section>
      </div>
    </PublicShell>
  );
}
