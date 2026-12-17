import { LogOut } from "lucide-react";

export default function SignOutButton({
  label = "Sign out",
  inline = false,
}: {
  label?: string;
  inline?: boolean;
}) {
  return (
    <button
      type="button"
      className={
        inline
          ? "text-sm underline text-neutral-foreground hover:text-foreground"
          : "button button-outline button-sm"
      }
      aria-label={label}
      onClick={() => {
        sessionStorage.removeItem("access_token");
        sessionStorage.removeItem("resend_token");
        window.location.replace(import.meta.env.BASE_URL + "login");
      }}
    >
      {inline ? (
        label
      ) : (
        <>
          <LogOut size={15} aria-hidden="true" />
          <span className="hidden sm:inline">{label}</span>
        </>
      )}
    </button>
  );
}
