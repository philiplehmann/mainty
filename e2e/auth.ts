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

/**
 * Accounts in Groups Org, whose roles come from Keycloak groups. Each is seeded
 * with a different role than its groups grant, except the owner (an owner must
 * be linked up front).
 */
export const groupAccounts = {
  owner: {
    email: "groupowner@example.com",
    password: "groupowner123",
    memberId: "group-owner",
  },
  admin: {
    email: "groupadmin@example.com",
    password: "groupadmin123",
    memberId: "group-admin",
  },
  member: {
    email: "groupmember@example.com",
    password: "groupmember123",
    memberId: "group-member",
  },
} as const;

export function signIn(page: Page, role: Role) {
  return signInWith(page, accounts[role]);
}

export async function signInWith(
  page: Page,
  { email, password }: { email: string; password: string },
) {
  await page.goto("/");
  await page.getByTestId("sign-in-sso").click();
  await page.waitForURL("**/realms/maintenance/protocol/openid-connect/auth**");
  // Keycloak's sign-in page has no test IDs; its stable element IDs stand in.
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
  await expect(page.getByTestId("sign-out")).toBeVisible();
}
