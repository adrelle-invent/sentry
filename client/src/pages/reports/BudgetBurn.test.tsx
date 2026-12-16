import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { getDummyReports } from "@/lib/dummyData";
import BudgetBurn from "./BudgetBurn";

test("shows each service once and distinguishes missing traffic from zero burn", async () => {
  const { services } = await getDummyReports("24h", "checkout");
  const service = services[0];
  if (!service.burn) throw new Error("Missing burn fixture");
  service.burn.latency = {
    state: "unknown",
    rates: { 5: null, 30: 0, 60: 1, 360: 2 },
  };
  const html = renderToStaticMarkup(<BudgetBurn services={services} />);
  expect(html.match(/Checkout API/g)).toHaveLength(1);
  expect(html).toContain(">Critical<");
  expect(html).toContain("Insufficient data");
  expect(html).toContain(">—<");
  expect(html).toContain(">0.00×<");
});

test("omits the panel for older report responses", async () => {
  const { services } = await getDummyReports("7d", "checkout");
  delete services[0].burn;
  expect(renderToStaticMarkup(<BudgetBurn services={services} />)).toBe("");
});
