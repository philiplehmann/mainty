import { expect, type Page, test } from "@playwright/test";
import { groupAccounts, signInWith } from "./auth";

// Groups Org maps Keycloak groups to roles. Every request here is refused, so
// the seeded data stays as the other specs expect it.

const org = "/o/groups-org";
const orgApi = "/api/orgs/groups-org";

function request(
  page: Page,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return page.evaluate(
    async ({ path, method, body }) => {
      const response = await fetch(path, {
        method,
        headers:
          body === undefined ? {} : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    { path, method, body },
  );
}

const roles = [
  { role: "owner", label: "Owner" },
  { role: "admin", label: "Administrator" },
  { role: "member", label: "Team member" },
] as const;

for (const { role, label } of roles) {
  const account = groupAccounts[role];
  test.describe(`with group roles as ${label.toLowerCase()}`, {
    tag: `@${role}`,
  }, () => {
    test.beforeEach(async ({ page }) => {
      await signInWith(page, account);
      await page.goto(org);
    });

    test("sign-in sets the role from the groups", async ({ page }) => {
      const { body } = await request(page, `${orgApi}/state`);
      expect(body.viewer).toMatchObject({
        role,
        isAdmin: role !== "member",
        rolesFromGroups: true,
        teamMemberId: account.memberId,
      });
    });

    test("roles can't be changed in the app", async ({ page }) => {
      const changeRole = await request(
        page,
        `${orgApi}/members/group-member/role`,
        "PUT",
        { role: "admin" },
      );
      expect(changeRole.status).toBe(role === "member" ? 403 : 409);
      const transfer = await request(
        page,
        `${orgApi}/transfer-ownership`,
        "POST",
        { memberId: "group-admin" },
      );
      expect(transfer.status).toBe(role === "owner" ? 409 : 403);
      const mapping = await request(page, `${orgApi}/role-mapping`);
      expect(mapping.status).toBe(role === "owner" ? 200 : 403);
    });

    if (role === "owner") {
      test("the owner sees the mapping and their groups", async ({ page }) => {
        const { body } = await request(page, `${orgApi}/role-mapping`);
        expect(body).toMatchObject({
          mapping: {
            ownerGroup: "planner-owners",
            adminGroup: "planner-admins",
          },
          groupsClaim: "groups",
          yourGroups: ["planner-owners"],
        });

        await page.goto(`${org}/settings`);
        const form = page.getByRole("form", { name: "Group role mapping" });
        await expect(form.getByLabel("Owner group")).toHaveValue(
          "planner-owners",
        );
        await expect(form.getByLabel("Administrator group")).toHaveValue(
          "planner-admins",
        );
        await expect(
          form.getByText("Your groups at your latest sign-in: planner-owners."),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Transfer ownership" }),
        ).toHaveCount(0);
      });

      test("the owner can't map ownership to a group they're not in", async ({
        page,
      }) => {
        const { status, body } = await request(
          page,
          `${orgApi}/role-mapping`,
          "PUT",
          { ownerGroup: "planner-admins", adminGroup: null },
        );
        expect(status).toBe(400);
        expect(body.error).toContain("planner-admins");
      });
    }

    if (role === "admin") {
      test("member pages show roles without a way to change them", async ({
        page,
      }) => {
        await page.goto(`${org}/members/group-member`);
        await expect(
          page.getByText("Roles follow identity provider groups", {
            exact: false,
          }),
        ).toBeVisible();
        await expect(page.getByLabel("Group Member role")).toHaveCount(0);
      });
    }
  });
}
