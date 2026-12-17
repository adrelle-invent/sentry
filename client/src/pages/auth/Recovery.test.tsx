import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import Recovery from "./Recovery";
import Login from "./Login";

it("offers password recovery without public signup", () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <Login />
    </MemoryRouter>,
  );
  expect(html).toContain('href="/forgot-password"');
  expect(html).not.toContain("/register");
});
it("requires a link and keeps its token out of the markup", () => {
  const page = (hash: string) =>
    renderToStaticMarkup(
      <MemoryRouter initialEntries={["/reset-password" + hash]}>
        <Recovery />
      </MemoryRouter>,
    );
  expect(page("")).not.toContain('name="new_password"');
  const html = page("#token=secret-link");
  expect(html).not.toContain("secret-link");
  expect(html).toContain('name="confirmation"');
  expect(html).not.toContain('name="current_password"');
});
