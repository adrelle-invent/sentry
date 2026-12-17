import ThemeToggle from "@/components/ThemeToggle";
import { useContext, useState, type FormEvent } from "react";
import { api, type SessionUser } from "@/lib/api";
import { UpdateSessionContext } from "@/lib/session";
import NewPasswordForm from "@/components/NewPasswordForm";

export default function Account({ user }: { user: SessionUser }) {
  const updateSession = useContext(UpdateSessionContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const first = String(data.get("first_name")).trim();
    const last = String(data.get("last_name")).trim();
    setSaved(false);
    setError("");
    if (!first || !last) {
      setError("Enter your first and last name.");
      return;
    }
    setBusy(true);
    try {
      const result = await api.updateProfile(first, last);
      updateSession(result);
      setSaved(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save your details.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-5 lg:grid-cols-2 items-start">
      <section className="card flex-row items-center justify-between p-5 gap-3 lg:col-span-2">
        <div>
          <h2 className="card-title">Appearance</h2>
          <p className="card-description">Choose the theme for this browser.</p>
        </div>
        <ThemeToggle />
      </section>
      <section className="card">
        <header className="card-header">
          <h2 className="card-title">Personal details</h2>
          <p className="card-description">
            You can update your name. Your email address is permanent.
          </p>
        </header>
        <form
          className="card-content space-y-4"
          onSubmit={save}
          onChange={() => setSaved(false)}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="form-group">
              <span className="form-label">First name</span>
              <input
                className="form-input"
                name="first_name"
                autoComplete="given-name"
                defaultValue={user.first_name}
                maxLength={100}
                required
              />
            </label>
            <label className="form-group">
              <span className="form-label">Last name</span>
              <input
                className="form-input"
                name="last_name"
                autoComplete="family-name"
                defaultValue={user.last_name}
                maxLength={100}
                required
              />
            </label>
          </div>
          <label className="form-group">
            <span className="form-label">Verified email</span>
            <input className="form-input" value={user.email} readOnly />
          </label>
          <div className="text-sm">
            Workspace role{" "}
            <span className="badge badge-neutral capitalize">{user.role}</span>
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {saved && (
            <p className="text-sm" role="status">
              Details saved.
            </p>
          )}
          <button className="button button-primary" disabled={busy}>
            {busy ? "Saving…" : "Save details"}
          </button>
        </form>
      </section>
      <section className="card">
        <header className="card-header">
          <h2 className="card-title">Change password</h2>
        </header>
        <div className="card-content">
          <NewPasswordForm />
        </div>
      </section>
    </div>
  );
}
