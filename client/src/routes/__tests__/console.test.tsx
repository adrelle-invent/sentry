import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import ConsoleGate from "@/components/ConsoleGate";
import VerifyEmail from "@/pages/auth/VerifyEmail";

afterEach(() => vi.unstubAllGlobals());

it.each([null, "unverified-token"])(
  "keeps console data hidden until the API validates %s",
  (token) => {
    vi.stubGlobal("sessionStorage", { getItem: () => token });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/issues"]}>
        <ConsoleGate>private issue details</ConsoleGate>
      </MemoryRouter>,
    );
    expect(html).not.toContain("private issue details");
    if (token) expect(html).toContain("Checking session");
  },
);

it("requires an explicit confirmation without displaying the signed token", () => {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/verify-email#token=private-link"]}>
      <VerifyEmail />
    </MemoryRouter>,
  );
  expect(html).toContain("Verify email");
  expect(html).toContain("<button");
  expect(html).not.toContain("private-link");
  expect(html).not.toContain("Email verified");
});

it("guides users without a verification link back to sign-in", () => {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/verify-email"]}>
      <VerifyEmail />
    </MemoryRouter>,
  );
  expect(html).toContain("verification email");
  expect(html).toContain('href="/login"');
  expect(html).not.toContain("API log");
  expect(html).not.toContain(">Verify email</button>");
});
