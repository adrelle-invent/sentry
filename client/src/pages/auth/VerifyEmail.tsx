import SignOutButton from "@/components/SignOutButton";
import ResendVerification from "./ResendVerification";
import { useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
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
  const resendToken = sessionStorage.getItem("resend_token");
  const pending =
    !token && state?.pendingVerification === true && !!resendToken;
  if (!token && !pending) {
    // The dashboard gate validates the session with /auth/me before rendering.
    const hasSession = isDemoMode || sessionStorage.getItem("access_token");
    return (
      <Navigate
        replace
        to={hasSession ? routes.dashboard.path : routes.login.path}
      />
    );
  }
  const canConfirm = !!token && !isDemoMode && !invalid && !verified;
  const Icon = verified ? CircleCheck : invalid ? MailWarning : Mail;

  async function confirm() {
    if (!token || !canConfirm || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.verifyEmail(token);
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname,
      );
      sessionStorage.removeItem("resend_token");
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

  if (pending) {
    return (
      <PublicShell>
        <div className="flex flex-1 flex-col gap-4 items-center justify-center px-4 py-10">
          <section className="card w-full max-w-md shadow-sm">
            <div className="p-6 space-y-4">
              <h1 className="text-2xl font-semibold tracking-tight">
                Verify email
              </h1>
              <p className="text-sm text-neutral-foreground leading-5">
                Before continuing, please verify your email address using the
                link
                {state.email && (
                  <>
                    {" "}
                    for{" "}
                    <strong className="[overflow-wrap:anywhere]">
                      {state.email}
                    </strong>
                  </>
                )}
                . If you need a new link, you can request one below.
              </p>
              <ResendVerification token={resendToken} />
            </div>
            <footer className="flex items-center justify-center gap-1 border-t bg-muted/30 px-6 py-2 text-sm text-neutral-foreground">
              Wrong account? <SignOutButton label="Log out" />
            </footer>
          </section>
        </div>
      </PublicShell>
    );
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
            {invalid && resendToken && (
              <ResendVerification token={resendToken} />
            )}
            {(verified || invalid || isDemoMode) && (
              <Link
                className={`button w-full ${verified ? "button-primary" : "button-outline"}`}
                to={routes.login.path}
                state={{ from: state?.from }}
              >
                Sign in
              </Link>
            )}
          </div>
        </section>
      </div>
    </PublicShell>
  );
}
