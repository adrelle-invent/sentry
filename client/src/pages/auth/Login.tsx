import { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, isDemoMode } from "@/lib/api";
import { routes } from "@/routes/manifest";
import AppLogo from "@/components/AppLogo";

export default function Login() {
  const navigate = useNavigate();

  useEffect(() => {
    const theme = localStorage.getItem("theme") || "dark";
    if (theme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, []);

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
        const result = await api.login(email, password);
        sessionStorage.setItem("access_token", result.access_token);
      }
      const destination = location.state?.from;
      navigate(typeof destination === "string" && destination.startsWith("/") && !destination.startsWith("//")
        ? destination : routes.dashboard.path, {
        replace: true,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground font-sans antialiased flex flex-col items-center justify-center py-12 px-4">
      {/* Logo + version */}
      <div className="flex items-center gap-2.5 mb-8">
        <AppLogo />
        <span className="badge badge-neutral badge-mono">v0.1.0 · pre-alpha</span>
      </div>

      <div className="w-full max-w-md">
        <div className="card">
          <form onSubmit={handleSubmit}>
            <div className="card-header">
              <h1 className="card-title text-base">Sign in to console</h1>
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
                  type="email"
                  required
                  placeholder="name@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="form-input"
                  autoComplete="email"
                />
              </div>

              <div className="form-group">
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="login-password" className="form-label mb-0">
                    Password
                  </label>
                </div>
                <input
                  id="login-password"
                  type="password"
                  required
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="form-input"
                  autoComplete="current-password"
                />
              </div>

              {location.state?.expired && !error && <p role="status">Your session ended. Please sign in again.</p>}
              {!isDemoMode && <p className="card-description">For an account or password reset, contact your workspace administrator.</p>}
              {error && <p className="form-error" role="alert">{error}</p>}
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
  );
}
