import { useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import PublicShell from "@/components/PublicShell";
import NewPasswordForm from "@/components/NewPasswordForm";
import { api, isDemoMode } from "@/lib/api";
import { routes } from "@/routes/manifest";

function ForgotPassword() {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const email = String(
        new FormData(event.currentTarget).get("email"),
      ).trim();
      const result = await api.forgotPassword(email);
      setFeedback(
        result.delivery === "log"
          ? "If the account is active, a reset link is available in the API log for 30 minutes."
          : "If the account is active, check your email for a reset link. It expires in 30 minutes.",
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not request a password reset.",
      );
    } finally {
      setBusy(false);
    }
  }
  return feedback ? (
    <p role="status" className="card-well text-sm">
      {feedback}
    </p>
  ) : (
    <form className="space-y-4" onSubmit={submit}>
      <div className="form-group">
        <label className="form-label" htmlFor="account-email">
          Account email
        </label>
        <input
          className="form-input"
          required
          id="account-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="name@company.com"
        />
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <button
        disabled={busy}
        className="button button-primary w-full"
        type="submit"
      >
        {busy ? "Requesting…" : "Request reset link"}
      </button>
    </form>
  );
}

export default function Recovery() {
  const { pathname, hash, state } = useLocation();
  const reset = pathname === routes.resetPassword.path;
  const token = new URLSearchParams(hash.slice(1)).get("token");
  return (
    <PublicShell>
      <div className="flex-1 flex items-center justify-center px-4 py-10">
        <section className="card max-w-md w-full">
          <header className="card-header">
            <h1 className="text-2xl font-semibold tracking-tight">
              {reset ? "Reset password" : "Forgot password?"}
            </h1>
          </header>
          <div className="card-content space-y-4">
            {isDemoMode ? (
              <p>Recovery is unavailable in demo mode.</p>
            ) : reset ? (
              <>
                {token ? (
                  <NewPasswordForm token={token} />
                ) : (
                  <p role="alert">
                    Open the full reset link or request another one.
                  </p>
                )}
                <Link
                  className="text-sm text-primary hover:underline block"
                  to={routes.forgotPassword.path}
                >
                  Request a new link
                </Link>
              </>
            ) : (
              <ForgotPassword />
            )}
            <Link
              to={routes.login.path}
              state={{ from: state?.from }}
              className="block text-center text-sm text-primary hover:underline"
            >
              Back to sign in
            </Link>
          </div>
        </section>
      </div>
    </PublicShell>
  );
}
