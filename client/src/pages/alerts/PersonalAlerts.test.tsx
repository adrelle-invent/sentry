import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Channels } from "./PersonalAlerts";

it("renders the signed-in user's saved choices for each channel", () => {
  const html = renderToStaticMarkup(<Channels preferences={{
    degradation: { in_app: true, email: false },
    recovery: { in_app: false, email: true },
    new_issue: { in_app: true, email: false },
    regression: { in_app: true, email: false },
  }} change={() => {}} />);
  const inputs = html.match(/<input[^>]*>/g) ?? [];
  expect(inputs).toHaveLength(8);
  expect(inputs.filter((input) => input.includes("checked")).map((input) =>
    input.match(/aria-label="([^"]+)"/)?.[1],
  )).toEqual([
    "Incident opened or escalated in app",
    "Incident resolved by email",
    "New issue in app",
    "Resolved issue returned in app",
  ]);
});
