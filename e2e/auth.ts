import { expect, type Page } from "@playwright/test";

/**
 * The seeded Keycloak accounts, one per organization role in Playwright Org.
 * Tests are tagged with the role they exercise (`@owner`, `@admin`, `@member`)
 * so CI can run each role's tests as its own job.
 */
export const accounts = {
  owner: {
    email: "admin@example.com",
    password: "admin123",
    memberId: "playwright-admin",
    name: "Playwright Admin",
  },
  admin: {
    email: "manager@example.com",
    password: "manager123",
    memberId: "playwright-manager",
    name: "Playwright Manager",
  },
  member: {
    email: "member@example.com",
    password: "member123",
    memberId: "playwright-member",
    name: "Playwright Member",
  },
} as const;

export type Role = keyof typeof accounts;

export async function signIn(page: Page, role: Role) {
  const { email, password } = accounts[role];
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
