import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { expect, it } from "vitest";
import RouteFallback from "@/components/RouteFallback";

it("offers a reload for a failed route without exposing the error", () => {
  const router = createMemoryRouter(
    [{ id: "page", path: "/", element: <div />, errorElement: <RouteFallback /> }],
    { hydrationData: { errors: { page: new Error("Internal diagnostics") } } },
  );
  const html = renderToStaticMarkup(<RouterProvider router={router} />);
  expect(html).toContain("This page couldn’t load");
  expect(html).toContain("Reload page");
  expect(html).not.toContain("Internal diagnostics");
  expect(html).not.toContain("Error 404");
  router.dispose();
});
