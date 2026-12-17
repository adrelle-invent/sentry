import { ApiError } from "@/lib/http";
import PasswordInput from "@/components/PasswordInput";
import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api, isDemoMode } from "@/lib/api";
import { routes } from "@/routes/manifest";
import PublicShell from "@/components/PublicShell";

export default function Login() {
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const location = useLocation();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError("");
    try {
      if (!isDemoMode) {
        const result = await api.login(email.trim(), password);
        sessionStorage.removeItem("resend_token");
        sessionStorage.setItem("access_token", result.access_token);
      }
      const destination = location.state?.from;
      navigate(
        typeof destination === "string" &&
          destination.startsWith("/") &&
          !destination.startsWith("//")
          ? destination
          : routes.dashboard.path,
        {
          replace: true,
        },
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === "EMAIL_UNVERIFIED") {
        const data = err.details;
        if (
          !data ||
          typeof data !== "object" ||
          !("resend_token" in data) ||
          typeof data.resend_token !== "string" ||
          !("email" in data) ||
          typeof data.email !== "string"
        ) {
          setError(err.message);
          return;
        }
        sessionStorage.removeItem("access_token");
        sessionStorage.setItem("resend_token", data.resend_token);
        navigate(routes.verifyEmail.path, {
          replace: true,
          state: {
            pendingVerification: true,
            email: data.email,
            from: location.state?.from,
          },
        });
        return;
      }
      setError(err instanceof Error ? err.message : "Unable to sign in.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <PublicShell>
      <div className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md">
          <div className="card">
            <form onSubmit={handleSubmit}>
              <div className="card-header">
                <h1 className="text-2xl font-semibold tracking-tight">
                  Sign in to console
                </h1>
                <p className="card-description">
                  {isDemoMode
                    ? "Demo mode. Use sample credentials only."
                    : "Use the account assigned to your workspace."}
                </p>
              </div>

              <div className="card-content flex flex-col gap-4">
                <div className="form-group">
                  <label htmlFor="login-email" className="form-label">
                    Email Address
                  </label>
                  <input
                    id="login-email"
                    name="email"
                    type="email"
                    required
                    placeholder="name@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="form-input"
                    autoComplete="username"
                  />
                </div>

                <div className="form-group">
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="login-password" className="form-label mb-0">
                      Password
                    </label>
                    {!isDemoMode && (
                      <Link
                        to={routes.forgotPassword.path}
                        state={{ from: location.state?.from }}
                        className="text-sm text-primary hover:underline"
                      >
                        Forgot password?
                      </Link>
                    )}
                  </div>
                  <PasswordInput
                    id="login-password"
                    name="password"
                    required
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                  />
                </div>

                {location.state?.passwordChanged && !error && (
                  <p role="status">
                    Password updated. Sign in with your new password.
                  </p>
                )}
                {location.state?.expired && !error && (
                  <p role="status">Your session ended. Please sign in again.</p>
                )}
                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="button button-default w-full mt-1"
                >
                  {isSubmitting ? "Signing in…" : "Sign in"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </PublicShell>
  );
}
