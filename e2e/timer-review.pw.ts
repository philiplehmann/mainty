import { expect, test } from "@playwright/test";
import { signIn } from "./auth";

test("a forgotten timer keeps running until its end time is reviewed", async ({
  page,
}) => {
  await signIn(page, "member@example.com", "member123");
  await page.clock.install({ time: new Date("2026-04-10T08:00:00") });
  await page.getByRole("link", { name: "Time tracking", exact: true }).click();
  await page.getByRole("button", { name: "Start timer" }).click();
  await expect(
    page.getByRole("status", { name: "Timer running" }),
  ).toBeVisible();
  await page.clock.fastForward("24:00:00");
  await page.getByRole("button", { name: "Stop timer" }).click();
  const dialog = page.getByRole("dialog", { name: "Review timer end" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(
    page.getByRole("status", { name: "Timer running" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Stop timer" }).click();
  await dialog.getByLabel("End time").fill("17:00");
  await dialog.getByRole("button", { name: "Save end time" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("article", { name: "2026-04-10 08:00–17:00" }),
  ).toBeVisible();
});
