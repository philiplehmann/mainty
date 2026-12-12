import { expect, test } from "@playwright/test";
import { accounts, signIn } from "./auth";

// One pass per organization role over what tells the roles apart in the app.
// The API's access rules per role are covered in e2e/api.

const org = "/o/playwright-org";
const orgApi = "/api/orgs/playwright-org";

// Sidebar link test IDs (`nav-<page>`). The absences link is checked by its
// label: administrators review "Absence requests", team members see "My absences".
const adminLinks = ["nav-audit", "nav-integrations", "nav-settings"];
const everyoneLinks = ["nav-time", "nav-projects", "nav-expenses"];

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
      await expect(page.getByTestId("nav-my-profile-role")).toHaveText(
        account.label,
      );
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
      for (const link of adminLinks)
        await expect(page.getByTestId(link)).toHaveCount(
          account.role === "member" ? 0 : 1,
        );
      // Contains, not equals: a count of waiting requests may follow the label.
      await expect(page.getByTestId("nav-absences")).toContainText(
        account.role === "member" ? "My absences" : "Absence requests",
      );
      for (const link of everyoneLinks)
        await expect(page.getByTestId(link)).toHaveCount(1);

      // Everyone sees the projects; only administrators manage them.
      await page.goto(`${org}/projects`);
      await expect(page.getByTestId("page-title")).toHaveText("Projects");
      await expect(page.getByTestId("project-new")).toHaveCount(
        account.role === "member" ? 0 : 1,
      );

      await page.goto(`${org}/integrations`);
      await expect(page.getByTestId("page-title")).toHaveText(
        account.role === "member" ? "Maintenance plan" : "Integrations",
      );

      await page.goto(`${org}/settings`);
      if (account.role === "member") {
        // Administrator pages send team members back to the plan.
        await expect(page.getByTestId("page-title")).toHaveText(
          "Maintenance plan",
        );
      } else {
        await expect(page.getByTestId("page-title")).toHaveText("Organization");
        // Only the owner may hand over or delete the organization.
        const ownerOnly = account.role === "owner" ? 1 : 0;
        await expect(page.getByTestId("transfer-ownership")).toHaveCount(
          ownerOnly,
        );
        await expect(page.getByTestId("delete-organization")).toHaveCount(
          ownerOnly,
        );
      }

      // Everyone has their own profile page.
      await page.getByTestId("nav-my-profile").click();
      await page.waitForURL(`**${org}/members/${account.memberId}`);
    });
  });
}

// Signed-out checks run with the least privileged role.
test.describe("signed out", { tag: "@member" }, () => {
  test("the app shows sign-in", async ({ page }) => {
    await page.goto(org);
    await expect(page.getByTestId("sign-in-sso")).toBeVisible();
  });
});
