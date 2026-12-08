import { expect, type Page } from "@playwright/test";

export async function signIn(page: Page, email: string, password: string) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Continue with organization SSO" })
    .click();
  await page.waitForURL("**/realms/maintenance/protocol/openid-connect/auth**");
  await page.locator("#username").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("#kc-login").click();
  await page.waitForURL("http://localhost:3100/**");
  await expect
    .poll(async () =>
      page.evaluate(async () =>
        fetch("/api/test/identity").then((response) => response.status),
      ),
    )
    .toBe(200);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
}
