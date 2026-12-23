import type { BurnSignal, ServiceReport } from "@/lib/api";

type BurnService = Pick<ServiceReport, "service_id" | "name" | "environment" | "burn">;

const states = {
  critical: ["Critical", "badge-destructive"],
  warning: ["Warning", "badge-warning"],
  below_threshold: ["Below threshold", "badge-neutral"],
  unknown: ["Insufficient data", "badge-neutral"],
} as const;

function BurnRow({
  name,
  signal,
  service,
}: {
  name: string;
  signal: BurnSignal;
  service?: BurnService;
}) {
  const [label, style] = states[signal.state];
  return (
    <tr>
      {service && (
        <th scope="rowgroup" rowSpan={2} className="text-left">
          {service.name}
          <div className="text-xs text-neutral-foreground">{service.environment}</div>
        </th>
      )}
      <td>{name}</td>
      {(["5", "30", "60", "360"] as const).map((minutes) => {
        const rate = signal.rates[minutes];
        return (
          <td className="table-numeric" key={minutes}>
            {rate === null ? "—" : rate.toFixed(2) + "×"}
          </td>
        );
      })}
      <td><span className={`badge ${style}`}>{label}</span></td>
    </tr>
  );
}

export default function BudgetBurn({ services }: { services: BurnService[] }) {
  if (!services.some((s) => s.burn)) return null;
  return (
    <details className="card">
      <summary className="cursor-pointer px-5 py-4 text-sm font-semibold">Current error budget burn</summary>
      <div className="px-5 pb-3">
        <p className="card-description">
          1× consumes the budget at the planned rate. These recent windows stay
          the same when you change the report period.
        </p>
      </div>
      <div className="card-content">
        <div tabIndex={0} className="table-container overflow-x-auto">
          <table className="table whitespace-nowrap" aria-label="Current budget burn by service">
            <thead>
              <tr>
                <th>Service</th><th>Objective</th><th>5 min</th><th>30 min</th>
                <th>1 hour</th><th>6 hours</th><th>Signal</th>
              </tr>
            </thead>
            {services.map((s) => s.burn && (
              <tbody key={s.service_id}>
                <BurnRow name="Success" signal={s.burn.success} service={s} />
                <BurnRow name="Latency" signal={s.burn.latency} />
              </tbody>
            ))}
          </table>
        </div>
      </div>
      <div className="card-footer text-sm">
        Critical requires at least 14.4× over both 5 minutes and 1 hour.
        Warning requires at least 6× over both 30 minutes and 6 hours.
        A dash means no eligible requests.
      </div>
    </details>
  );
}
