import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Copy, Mail } from "lucide-react";
import PublicShell from "@/components/PublicShell";
import { routes } from "@/routes/manifest";

export default function AccountRequest() {
  const { pathname, state } = useLocation();
  const register = pathname === routes.register.path;
  const [email, setEmail] = useState("");
  const [feedback, setFeedback] = useState("");
  const subject = register
    ? "AD. Sentry registration request"
    : "AD. Sentry password reset request";
  const message = register
    ? `Please create a member account for ${email.trim()} in our AD. Sentry workspace and let me know how to verify my email.`
    : `Please help me reset the password for my AD. Sentry account (${email.trim()}). How should I confirm my identity?`;
  const contact = import.meta.env.VITE_WORKSPACE_CONTACT?.trim() || "";

  async function prepare(copy: boolean) {
    setFeedback("");
    if (!copy) {
      window.location.href = `mailto:${encodeURIComponent(contact)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
      return;
    }
    try {
      await navigator.clipboard.writeText(message);
      setFeedback("Copied. Send the request to your workspace administrator.");
    } catch {
      setFeedback(message);
    }
  }

  return (
    <PublicShell>
      <div className="flex-1 flex items-center justify-center px-4 py-10">
        <section className="card w-full max-w-md">
          <header className="card-header">
            <h1 className="text-2xl font-semibold tracking-tight">
              {register ? "Register for access" : "Forgot password?"}
            </h1>
            <p className="card-description">
              {register
                ? "Your workspace administrator creates accounts. Request access with your work email."
                : "Your workspace administrator can reset your password after confirming your identity."}
            </p>
          </header>
          <form
            className="card-content space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const action = (e.nativeEvent as SubmitEvent).submitter;
              void prepare(action?.getAttribute("value") === "copy");
            }}
          >
            <div className="form-group">
              <label className="form-label" htmlFor="request-email">
                {register ? "Work email" : "Account email"}
              </label>
              <input
                id="request-email"
                type="email"
                autoComplete="email"
                placeholder="name@company.com"
                className="form-input"
                required
                maxLength={254}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setFeedback("");
                }}
              />
            </div>
            <p className="card-description">
              {contact
                ? `Send your request to ${contact}.`
                : "Add your administrator’s address in your email app, or copy the request into your team chat."}{" "}
              Never include a password.
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="button button-primary flex-1">
                <Mail size={16} /> Draft email
              </button>
              <button
                type="submit"
                value="copy"
                className="button button-outline flex-1"
              >
                <Copy size={16} /> Copy request
              </button>
            </div>
            {feedback && (
              <p role="status" className="card-well text-sm break-words">
                {feedback}
              </p>
            )}
            <Link
              className="block text-sm text-center text-primary hover:underline"
              to={routes.login.path}
              state={{ from: state?.from }}
            >
              Back to sign in
            </Link>
          </form>
        </section>
      </div>
    </PublicShell>
  );
}
