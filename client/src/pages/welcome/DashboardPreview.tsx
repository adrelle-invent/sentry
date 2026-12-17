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
    requests: 1_000_000_000,
    failures: 920_000,
    fast: 98.4,
    note: "Checkout is meeting both targets, with 8% of its error budget left.",
  },
  {
    label: "During",
    requests: 1_010_000_000,
    failures: 1_100_000,
    fast: 98.1,
    note: "180,000 of 10 million checkout requests failed during the spike, exhausting the 30-day error budget.",
  },
  {
    label: "After",
    requests: 1_020_000_000,
    failures: 1_100_000,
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

const marketplaceServices = [
  service("search-api", 18_500_000_000, 3_700_000, 91.2),
  service("payments-api", 800_000_000, 320_000, 99.2),
  service("catalog-api", 32_000_000_000, 3_840_000, 97.6),
  service("api-gateway", 84_000_000_000, 4_200_000, 99.8),
  service("recommendations", 12_400_000_000, 2_480_000, 96.3),
  service("inventory-api", 8_300_000_000, 830_000, 99.1),
  service("pricing-api", 16_000_000_000, 960_000, 98.7),
  service("shopping-cart", 4_200_000_000, 420_000, 99.3),
  service("order-history", 2_100_000_000, 315_000, 97.8),
  service("fraud-detection", 910_000_000, 182_000, 96.4),
  service("shipping-rates", 1_500_000_000, 900_000, 95.7),
  service("identity-api", 14_000_000_000, 700_000, 99.6),
  service("notifications", 3_700_000_000, 370_000, 98.6),
  service("product-reviews", 6_800_000_000, 680_000, 98.2),
  service("wishlist-api", 2_400_000_000, 480_000, 99.4),
  service("promotions", 5_600_000_000, 840_000, 98.8),
  service("seller-portal", 1_200_000_000, 180_000, 97.2),
  service("delivery-tracking", 3_500_000_000, 875_000, 96.8),
  service("returns-api", 260_000_000, 52_000, 99.5),
];

export default function DashboardPreview() {
  const [index, setIndex] = useState(1);
  const stage = stages[index];
  const services = [
    service("checkout-api", stage.requests, stage.failures, stage.fast),
    ...marketplaceServices,
  ];
  const current = services.reduce(
    (totals, { current }) => ({
      requests: totals.requests + current.requests,
      failures: totals.failures + current.failures,
    }),
    { requests: 0, failures: 0 },
  );
  const averageRate = Math.round(
    current.requests / (objectives.window_days * 86_400),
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
        <p className="text-sm text-neutral-foreground">
          Marketplace · {averageRate.toLocaleString()} requests/sec on average
          across all services
        </p>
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
