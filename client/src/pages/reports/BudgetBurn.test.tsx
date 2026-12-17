import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import BudgetBurn from "./BudgetBurn";

const service = {
  service_id: "checkout",
  name: "Checkout API",
  environment: "production",
};

test("shows each service once and distinguishes missing traffic from zero burn", () => {
  const services = [
    {
      ...service,
      burn: {
        success: {
          state: "critical",
          rates: { 5: 18, 30: 10, 60: 15, 360: 3 },
        },
        latency: { state: "unknown", rates: { 5: null, 30: 0, 60: 1, 360: 2 } },
      } as const,
    },
  ];
  const html = renderToStaticMarkup(<BudgetBurn services={services} />);
  expect(html.match(/Checkout API/g)).toHaveLength(1);
  expect(html).toContain(">Critical<");
  expect(html).toContain("Insufficient data");
  expect(html).toContain(">—<");
  expect(html).toContain(">0.00×<");
});

test("omits the panel for older report responses", () => {
  const services = [service];
  expect(renderToStaticMarkup(<BudgetBurn services={services} />)).toBe("");
});
