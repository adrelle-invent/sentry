import { useEffect, useState } from "react";
import SignOutButton from "@/components/SignOutButton";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/http";

export default function ResendVerification({
  token,
  showLogout = false,
}: {
  token: string;
  showLogout?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  async function resend() {
    if (busy || seconds) return;
    setBusy(true);
    setError("");
    setAccepted(false);
    try {
      await api.resendVerification(token);
      setAccepted(true);
      setSeconds(60);
    } catch (err) {
      if (err instanceof ApiError && err.code === "RESEND_EXPIRED") {
        sessionStorage.removeItem("resend_token");
        window.location.replace(import.meta.env.BASE_URL + "login");
      } else if (err instanceof ApiError && err.status === 429) {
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
    <div className="space-y-3">
      {accepted && (
        <p role="status" className="text-sm font-medium text-success">
          A new verification link is ready. It expires in 30 minutes.
        </p>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <button
          className="button bg-foreground text-background text-xs uppercase tracking-widest font-semibold rounded-md"
          type="button"
          onClick={resend}
          disabled={busy || seconds > 0}
        >
          {busy
            ? "Requesting…"
            : seconds
              ? `Resend in ${seconds}s`
              : "Resend Verification Email"}
        </button>
        {showLogout && <SignOutButton label="Log out" inline />}
      </div>
    </div>
  );
}
