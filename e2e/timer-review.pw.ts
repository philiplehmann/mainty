import { expect, test } from "@playwright/test";
import { signIn } from "./auth";

test("a forgotten timer keeps running until its end time is reviewed", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.clock.install({ time: new Date("2026-04-10T08:00:00") });
  await page.getByTestId("nav-time").click();
  await page.getByTestId("timer-start").click();
  await expect(page.getByTestId("timer-running")).toBeVisible();
  await page.clock.fastForward("24:00:00");
  await page.getByTestId("timer-stop").click();
  const dialog = page.getByTestId("timer-review-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("timer-review-cancel").click();
  await expect(page.getByTestId("timer-running")).toBeVisible();
  await page.getByTestId("timer-stop").click();
  await dialog.getByTestId("timer-review-time-input").fill("17:00");
  await dialog.getByTestId("timer-review-save").click();
  await expect(dialog).toHaveCount(0);
  const entry = page.getByTestId("time-entry-2026-04-10-08:00");
  await expect(entry).toBeVisible();
  await expect(entry).toContainText("08:00–17:00");
});
