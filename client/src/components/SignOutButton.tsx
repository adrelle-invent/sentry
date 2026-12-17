import { LogOut } from "lucide-react";

export default function SignOutButton({
  label = "Sign out",
}: {
  label?: string;
}) {
  return (
    <button
      type="button"
      className="button button-outline button-sm"
      aria-label={label}
      onClick={() => {
        sessionStorage.removeItem("access_token");
        sessionStorage.removeItem("resend_token");
        window.location.replace(import.meta.env.BASE_URL + "login");
      }}
    >
      <LogOut size={15} aria-hidden="true" />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
