import { Moon, Sun } from "lucide-react";
import { useState } from "react";

export default function ThemeToggle() {
  const [dark, setDark] = useState(
    () =>
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("dark"),
  );
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
  function toggle() {
    document.documentElement.classList.toggle("dark", !dark);
    setDark(!dark);
    try {
      localStorage.setItem("theme", dark ? "light" : "dark");
    } catch {
      // The theme still applies to the current document without storage.
    }
  }
  return (
    <button
      className="button button-outline button-sm shrink-0"
      type="button"
      title={label}
      aria-label={label}
      onClick={toggle}
    >
      {dark ? <Sun size={17} /> : <Moon size={17} />}
      {dark ? "Light mode" : "Dark mode"}
    </button>
  );
}
