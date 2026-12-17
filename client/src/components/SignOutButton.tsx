import { LogOut } from "lucide-react";

export default function SignOutButton({
  label = "Sign out",
  compact = false,
}: {
  label?: string;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      title={compact ? label : undefined}
      className={
        compact
          ? "button button-ghost button-icon"
          : "button button-ghost button-sm text-neutral-foreground"
      }
      aria-label={label}
      onClick={() => {
        sessionStorage.removeItem("access_token");
        sessionStorage.removeItem("resend_token");
        window.location.replace(import.meta.env.BASE_URL + "login");
      }}
    >
      <LogOut size={15} aria-hidden="true" />
      {!compact && <span>{label}</span>}
    </button>
  );
}
