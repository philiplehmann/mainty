import { expect, test } from "@playwright/test";
import { signIn } from "./auth";

// The API's security rules are covered in e2e/api; this is the UI side.

test("resetting the calendar link retires the old one", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.getByRole("link", { name: /My profile/ }).click();
  const field = page.getByRole("textbox", {
    name: "Calendar subscription URL",
  });
  await expect(field).toHaveValue(/^http/);
  const before = await field.inputValue();
  const feedStatus = (url: string) =>
    page.evaluate(
      (path) => fetch(path).then((response) => response.status),
      new URL(url).pathname,
    );

  page.once("dialog", (confirm) => void confirm.accept());
  await page.getByRole("button", { name: "Reset link" }).click();
  await expect(
    page.getByText("New calendar link created. The old link no longer works."),
  ).toBeVisible();
  await expect(field).not.toHaveValue(before);
  expect(await feedStatus(before)).toBe(404);
  expect(await feedStatus(await field.inputValue())).toBe(200);
});
