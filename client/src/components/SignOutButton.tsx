import { LogOut } from "lucide-react";

export default function SignOutButton({
  label = "Sign out",
  iconOnly = false,
}: {
  label?: string;
  iconOnly?: boolean;
}) {
  return (
    <button
      type="button"
      title={iconOnly ? label : undefined}
      className={
        iconOnly
          ? "button button-ghost button-icon shrink-0 text-neutral-foreground hover:text-foreground"
          : "font-medium text-primary hover:underline py-2 rounded-sm focus-visible:outline-2"
      }
      aria-label={label}
      onClick={() => {
        sessionStorage.removeItem("access_token");
        sessionStorage.removeItem("resend_token");
        window.location.replace(import.meta.env.BASE_URL + "login");
      }}
    >
      {iconOnly ? <LogOut size={17} aria-hidden="true" /> : label}
    </button>
  );
}
