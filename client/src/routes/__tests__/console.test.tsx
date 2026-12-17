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
  vi.stubGlobal("sessionStorage", { getItem: () => null });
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

it.each([null, "session"])(
  "skips the verification form on bare visits with %s",
  (token) => {
    vi.stubGlobal("sessionStorage", { getItem: () => token });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/verify-email"]}>
        <VerifyEmail />
      </MemoryRouter>,
    );
    expect(html).toBe("");
  },
);

it("shows pending instructions after unverified login without allowing confirmation", () => {
  vi.stubGlobal("sessionStorage", { getItem: () => "resend-only" });
  const html = renderToStaticMarkup(
    <MemoryRouter
      initialEntries={[
        {
          pathname: "/verify-email",
          state: { pendingVerification: true, email: "member@example.org" },
        },
      ]}
    >
      <VerifyEmail />
    </MemoryRouter>,
  );
  expect(html).toContain("Verify your email before signing in");
  expect(html).toContain("member@example.org");
  expect(html).not.toContain("<input");
  expect(html).not.toContain("resend-only");
  expect(html).toContain("Resend verification link");
  expect(html).toContain('aria-label="Log out"');
  expect(html).not.toContain('href="/login"');
  expect(html).not.toContain(">Verify email</button>");
});
