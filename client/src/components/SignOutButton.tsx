import { LogOut } from "lucide-react";

export default function SignOutButton({
  label = "Sign out",
  menuItem = false,
}: {
  label?: string;
  menuItem?: boolean;
}) {
  return (
    <button
      type="button"
      className={
        menuItem
          ? "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-danger hover:bg-card-nested focus-visible:bg-card-nested"
          : "font-medium text-primary hover:underline py-2 rounded-sm focus-visible:outline-2"
      }
      aria-label={label}
      onClick={() => {
        sessionStorage.removeItem("access_token");
        sessionStorage.removeItem("resend_token");
        window.location.replace(import.meta.env.BASE_URL + "login");
      }}
    >
      {menuItem && <LogOut size={16} aria-hidden="true" />}
      {label}
    </button>
  );
}
