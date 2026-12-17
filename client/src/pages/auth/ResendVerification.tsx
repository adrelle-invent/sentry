import { useEffect, useState, type FormEvent } from "react";
import { Mail } from "lucide-react";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/http";

export default function ResendVerification({ email }: { email?: string }) {
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  async function resend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || seconds) return;
    const address =
      email || String(new FormData(event.currentTarget).get("email")).trim();
    setBusy(true);
    setError("");
    setAccepted(false);
    try {
      await api.resendVerification(address);
      setAccepted(true);
      setSeconds(60);
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setError(
          "Too many requests. Please wait a minute before trying again.",
        );
        setSeconds(60);
      } else {
        setError("Could not request a new link. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-3" onSubmit={resend}>
      {!email && (
        <label className="form-group">
          <span className="form-label">Account email</span>
          <input
            type="email"
            name="email"
            className="form-input"
            required
            autoComplete="email"
            disabled={busy || seconds > 0}
            onChange={() => setAccepted(false)}
          />
        </label>
      )}
      <button
        className="button button-primary w-full"
        type="submit"
        disabled={busy || seconds > 0}
      >
        <Mail size={16} aria-hidden="true" />
        {busy
          ? "Requesting…"
          : seconds
            ? `Resend in ${seconds}s`
            : "Resend verification link"}
      </button>
      {accepted && (
        <p role="status" className="card-description">
          Request received. If your account still needs verification, a new link
          will be valid for 30 minutes.
        </p>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </form>
  );
}
