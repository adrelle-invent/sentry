import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import PasswordInput from "./PasswordInput";

it("masks passwords by default and keeps the toggle out of form submission", () => {
  const html = renderToStaticMarkup(
    <PasswordInput
      id="pass"
      name="password"
      required
      minLength={12}
      autoComplete="new-password"
    />,
  );
  expect(html).toContain('type="password"');
  expect(html).toContain('type="button"');
  expect(html).toContain('aria-controls="pass"');
  expect(html).toContain('aria-label="Show password"');
  expect(html).toContain('minLength="12"');
});
