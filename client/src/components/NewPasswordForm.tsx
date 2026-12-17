import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { routes } from "@/routes/manifest";
import PasswordInput from "./PasswordInput";

export default function NewPasswordForm({ token }: { token?: string }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const password = String(data.get("new_password"));
    if (password !== data.get("confirmation")) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (token !== undefined) await api.resetPassword(token, password);
      else
        await api.changePassword(
          String(data.get("current_password")),
          password,
        );
      sessionStorage.removeItem("access_token");
      navigate(routes.login.path, {
        replace: true,
        state: { passwordChanged: true },
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to update password.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="space-y-4" onSubmit={submit}>
      {token === undefined && (
        <div className="form-group">
          <label className="form-label" htmlFor="current-password">
            Current password
          </label>
          <PasswordInput
            id="current-password"
            name="current_password"
            required
            autoComplete="current-password"
          />
        </div>
      )}
      <div className="form-group">
        <label className="form-label" htmlFor="new-password">
          New password
        </label>
        <PasswordInput
          id="new-password"
          name="new_password"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required
          aria-describedby="password-help"
        />
        <p className="card-description" id="password-help">
          Use 12 to 128 characters. This signs you out of all sessions.
        </p>
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor="confirm-password">
          Confirm new password
        </label>
        <PasswordInput
          id="confirm-password"
          name="confirmation"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required
        />
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <button className="button button-primary" disabled={busy} type="submit">
        {busy
          ? "Saving…"
          : token === undefined
            ? "Change password"
            : "Reset password"}
      </button>
    </form>
  );
}
