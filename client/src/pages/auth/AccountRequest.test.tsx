import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import AccountRequest from "./AccountRequest";
import Login from "./Login";

it("links sign-in to both account requests", () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <Login />
    </MemoryRouter>,
  );
  expect(html).toContain('href="/register"');
  expect(html).toContain('href="/forgot-password"');
});

it.each(["/register", "/forgot-password"])(
  "requests help at %s without asking for a password",
  (path) => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={[path]}>
        <AccountRequest />
      </MemoryRouter>,
    );
    expect(html).toContain(
      path === "/register" ? "Register for access" : "Forgot password?",
    );
    expect(html).toContain('href="/login"');
    expect(html).not.toContain('type="password"');
  },
);
