import { useState, type ComponentProps } from "react";
import { Eye, EyeOff } from "lucide-react";

export default function PasswordInput(
  props: Omit<ComponentProps<"input">, "type">,
) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <div className="relative">
      <input
        {...props}
        type={visible ? "text" : "password"}
        className="form-input pr-11"
      />
      <button
        type="button"
        className="absolute right-1 top-1/2 -translate-y-1/2 button button-ghost button-icon button-sm"
        aria-controls={props.id}
        aria-label={visible ? "Hide password" : "Show password"}
        onClick={() => setVisible(!visible)}
      >
        <Icon size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
