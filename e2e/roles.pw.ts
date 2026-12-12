import { expect, test } from "@playwright/test";
import { accounts, signIn } from "./auth";

// One pass per organization role over what tells the roles apart in the app.
// The API's access rules per role are covered in e2e/api.

const org = "/o/playwright-org";
const orgApi = "/api/orgs/playwright-org";

const adminLinks = [
  "Absence requests",
  "Audit log",
  "Integrations",
  "Organization",
];
const everyoneLinks = ["Time tracking", "Projects", "Expenses"];

const roles = [
  { role: "owner", label: "Owner" },
  { role: "admin", label: "Administrator" },
  { role: "member", label: "Team member" },
] as const;

for (const { role, label } of roles) {
  const account = { role, label, ...accounts[role] };
  test.describe(`as ${label.toLowerCase()}`, { tag: `@${role}` }, () => {
    test.beforeEach(async ({ page }) => {
      await signIn(page, role);
      await page.waitForURL(`**${org}`);
    });

    test("the session carries the role", async ({ page }) => {
      await expect(
        page.getByText(account.label, { exact: false }).first(),
      ).toBeVisible();
      const session = await page.evaluate(() =>
        fetch("/api/session").then((response) => response.json()),
      );
      expect(session.organizations).toEqual([
        expect.objectContaining({
          slug: "playwright-org",
          role: account.role,
          teamMemberId: account.memberId,
        }),
      ]);
      const state = await page.evaluate(
        (path) => fetch(path).then((response) => response.json()),
        `${orgApi}/state`,
      );
      expect(state.viewer).toMatchObject({
        role: account.role,
        isAdmin: account.role !== "member",
        teamMemberId: account.memberId,
      });
    });

    test("the sidebar and pages match the role", async ({ page }) => {
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      for (const link of adminLinks)
        await expect(nav.getByRole("link", { name: link })).toHaveCount(
          account.role === "member" ? 0 : 1,
        );
      for (const link of everyoneLinks)
        await expect(
          nav.getByRole("link", { name: link, exact: true }),
        ).toHaveCount(1);

      // Everyone sees the projects; only administrators manage them.
      await page.goto(`${org}/projects`);
      await expect(
        page.getByRole("heading", { level: 1, name: "Projects" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "New project" }),
      ).toHaveCount(account.role === "member" ? 0 : 1);

      await page.goto(`${org}/integrations`);
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: account.role === "member" ? "Maintenance plan" : "Integrations",
        }),
      ).toBeVisible();

      await page.goto(`${org}/settings`);
      if (account.role === "member") {
        // Administrator pages send team members back to the plan.
        await expect(
          page.getByRole("heading", { level: 1, name: "Maintenance plan" }),
        ).toBeVisible();
      } else {
        await expect(
          page.getByRole("heading", { level: 1, name: "Organization" }),
        ).toBeVisible();
        // Only the owner may hand over or delete the organization.
        const ownerOnly = account.role === "owner" ? 1 : 0;
        await expect(
          page.getByRole("button", { name: "Transfer ownership" }),
        ).toHaveCount(ownerOnly);
        await expect(
          page.getByRole("button", { name: "Delete organization" }),
        ).toHaveCount(ownerOnly);
      }

      // Everyone has their own profile page.
      await page.getByRole("link", { name: /My profile/ }).click();
      await page.waitForURL(`**${org}/members/${account.memberId}`);
    });
  });
}

// Signed-out checks run with the least privileged role.
test.describe("signed out", { tag: "@member" }, () => {
  test("the app shows sign-in", async ({ page }) => {
    await page.goto(org);
    await expect(
      page.getByRole("button", { name: "Continue with organization SSO" }),
    ).toBeVisible();
  });
});
