import { expect, test } from "@playwright/test";
import { signIn } from "./auth";

// The API's security rules are covered in e2e/api; this is the UI side.

test("resetting the calendar link retires the old one", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.getByTestId("nav-my-profile").click();
  const field = page.getByTestId("calendar-link-url");
  await expect(field).toHaveValue(/^http/);
  const before = await field.inputValue();
  const feedStatus = (url: string) =>
    page.evaluate(
      (path) => fetch(path).then((response) => response.status),
      new URL(url).pathname,
    );

  page.once("dialog", (confirm) => void confirm.accept());
  await page.getByTestId("calendar-link-reset").click();
  await expect(page.getByTestId("toast")).toHaveText(
    "New calendar link created. The old link no longer works.",
  );
  await expect(field).not.toHaveValue(before);
  expect(await feedStatus(before)).toBe(404);
  expect(await feedStatus(await field.inputValue())).toBe(200);
});
