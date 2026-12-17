import type { LucideIcon } from "lucide-react";

type Metric = {
  label: string;
  value: string | number;
  detail?: string;
  icon: LucideIcon;
  tone?: string;
};

export default function MetricGrid({ cards }: { cards: Metric[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map(({ label, value, detail, icon: Icon, tone }) => (
        <div key={label} className="card gap-1 p-4">
          <div className="flex items-center justify-between gap-2 text-sm font-medium">
            {label}
            <Icon
              aria-hidden="true"
              size={16}
              className={`shrink-0 max-sm:hidden ${tone ?? "text-neutral-foreground"}`}
            />
          </div>
          <strong className="text-xl md:text-2xl tracking-tight tabular-nums break-words">
            {value}
          </strong>
          {detail && (
            <span className="text-xs text-neutral-foreground">{detail}</span>
          )}
        </div>
      ))}
    </div>
  );
}
