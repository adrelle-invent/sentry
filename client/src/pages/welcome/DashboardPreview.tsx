import { useState } from "react";
import { ArrowDown, LayoutDashboard } from "lucide-react";
import ServiceObjectives from "@/components/ServiceObjectives";

const objectives = {
  success_percent: 99.9,
  latency_percent: 95,
  latency_ms: 500,
  window_days: 30,
};
const stages = [
  {
    label: "Before",
    requests: 1_000_000,
    failures: 920,
    fast: 98.4,
    note: "Checkout is meeting both targets, with 8% of its error budget left.",
  },
  {
    label: "During",
    requests: 1_010_000,
    failures: 1_100,
    fast: 98.1,
    note: "Checkout has exceeded its error budget. Its latency is still on target.",
  },
  {
    label: "After",
    requests: 1_020_000,
    failures: 1_100,
    fast: 98.1,
    note: "The incident has closed. Checkout is still below its 30-day success target.",
  },
];

function service(
  name: string,
  requests: number,
  failures: number,
  fast: number,
) {
  const allowedFailures = Math.round(
    (requests * (100 - objectives.success_percent)) / 100,
  );
  return {
    name,
    service_id: name,
    environment: "production",
    current: {
      requests,
      failures,
      success_percent: (100 * (requests - failures)) / requests,
      latency_percent: fast,
      success_met: failures <= allowedFailures,
      latency_met: fast >= objectives.latency_percent,
      budget_used_percent: (100 * failures) / allowedFailures,
    },
  };
}

export default function DashboardPreview() {
  const [index, setIndex] = useState(1);
  const stage = stages[index];
  const services = [
    service("checkout-api", stage.requests, stage.failures, stage.fast),
    service("payments-api", 800_000, 320, 99.2),
    service("catalog-api", 2_000_000, 240, 97.6),
  ];
  const current = services.reduce(
    (totals, { current }) => ({
      requests: totals.requests + current.requests,
      failures: totals.failures + current.failures,
    }),
    { requests: 0, failures: 0 },
  );
  return (
    <section
      id="preview"
      aria-label="Dashboard preview"
      className="scroll-mt-5 mx-auto w-full max-w-6xl rounded-2xl border bg-card shadow-lg overflow-hidden"
    >
      <div className="flex items-center flex-wrap justify-between gap-3 py-4 px-4 sm:px-6 border-b">
        <div className="flex items-center gap-2">
          <LayoutDashboard size={18} className="text-primary" />
          <h2 className="text-base font-semibold">Dashboard</h2>
          <span className="badge badge-neutral">Sample data</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-medium text-neutral-foreground">
            Checkout incident
          </span>
          <div
            role="group"
            aria-label="Checkout incident stage"
            className="segmented-switcher"
          >
            {stages.map(({ label }, i) => (
              <button
                key={label}
                className={`segmented-tab ${i === index ? "active" : ""}`}
                aria-pressed={i === index}
                onClick={() => setIndex(i)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="space-y-4 bg-background p-3 sm:p-5">
        <ServiceObjectives
          report={{ services, current, objectives }}
          activeIncidents={index === 1 ? 1 : 0}
          action={<span className="badge badge-neutral">Rolling 30 days</span>}
        />
      </div>
      <div className="flex flex-wrap justify-between items-center gap-2 border-t px-5 py-4 text-sm">
        <p role="status">{stage.note}</p>
        <a
          href="#workflow"
          className="inline-flex items-center gap-2 text-primary font-medium hover:underline"
        >
          Follow the incident <ArrowDown size={14} />
        </a>
      </div>
    </section>
  );
}
