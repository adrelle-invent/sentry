import { renderToStaticMarkup } from "react-dom/server";
import { it, expect } from "vitest";
import Loading from "./Loading";

it.each([
  "welcome",
  "auth",
  "session",
  "page",
  "overview",
  "metrics",
  "rows",
  "inline",
] as const)(
  "announces the %s skeleton once and respects reduced motion",
  (variant) => {
    const html = renderToStaticMarkup(
      <Loading label="Loading services" variant={variant} />,
    );
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toContain("Loading services");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("motion-safe:animate-pulse");
  },
);
