import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export default function EmptyState({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <div className="rounded-lg bg-muted p-2.5 text-neutral-foreground">
        <Icon size={20} aria-hidden="true" />
      </div>
      <p className="text-sm font-semibold">{title}</p>
      <div className="max-w-sm text-sm text-neutral-foreground">{children}</div>
    </div>
  );
}
