import { expect, type Page, test } from "@playwright/test";
import { accounts, signIn } from "./auth";

// One pass per organization role over the access rules that tell the roles
// apart. Every request here is either refused or changes nothing, so the
// seeded data stays as the other specs expect it.

const org = "/o/playwright-org";
const orgApi = "/api/orgs/playwright-org";

function request(
  page: Page,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<number> {
  return page.evaluate(
    async ({ path, method, body }) =>
      (
        await fetch(path, {
          method,
          headers:
            body === undefined ? {} : { "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
      ).status,
    { path, method, body },
  );
}

/** Requests whose answer depends on the role, and what each role gets. */
const checks: {
  name: string;
  path: string;
  method?: string;
  body?: unknown;
  expected: Record<"owner" | "admin" | "member", number | null>;
}[] = [
  {
    name: "read the organization",
    path: `${orgApi}/state`,
    expected: { owner: 200, admin: 200, member: 200 },
  },
  {
    name: "read another organization",
    path: "/api/orgs/other-org/state",
    expected: { owner: 404, admin: 404, member: 404 },
  },
  {
    name: "read a colleague's time",
    path: `${orgApi}/time?from=2026-01-01&to=2026-01-31&memberId=cover-member`,
    expected: { owner: 200, admin: 200, member: 403 },
  },
  {
    name: "read a colleague's expenses",
    path: `${orgApi}/expenses?memberId=cover-member`,
    expected: { owner: 200, admin: 200, member: 403 },
  },
  {
    name: "read the finance settings",
    path: `${orgApi}/finance`,
    expected: { owner: 200, admin: 200, member: 403 },
  },
  {
    // Sends the current default, so administrators change nothing.
    name: "change the expense currencies",
    path: `${orgApi}/finance/currencies`,
    method: "PUT",
    body: { currency: "CHF" },
    expected: { owner: 200, admin: 200, member: 403 },
  },
  {
    name: "read the exchange-rate preview",
    path: `${orgApi}/expenses/exchange-rates`,
    expected: { owner: 200, admin: 200, member: 200 },
  },
  {
    name: "read a colleague's bank details",
    path: `${orgApi}/members/cover-member/payment-details`,
    expected: { owner: 200, admin: 200, member: 403 },
  },
  {
    // Administrators get past the permission check; the seeded data has no
    // finance settings, so the file can't be built.
    name: "download a payment file",
    path: `${orgApi}/expenses/report?format=pain001`,
    expected: { owner: 400, admin: 400, member: 403 },
  },
  {
    name: "export accounting files",
    path: `${orgApi}/expenses/report?format=journal`,
    expected: { owner: null, admin: null, member: 403 },
  },
  {
    // Not sent as an administrator: it would change the settings.
    name: "change the finance settings",
    path: `${orgApi}/finance`,
    method: "PUT",
    body: {
      iban: null,
      bic: null,
      expenseAccount: null,
      payableAccount: null,
      datevConsultant: null,
      datevClient: null,
      fiscalYearStartMonth: 1,
      accountLength: 4,
    },
    expected: { owner: null, admin: null, member: 403 },
  },
  {
    // Not sent as an administrator: it would change the details.
    name: "change a colleague's bank details",
    path: `${orgApi}/members/cover-member/payment-details`,
    method: "PUT",
    body: {
      iban: "CH9300762011623852957",
      bic: null,
      street: null,
      postalCode: null,
      town: "Bern",
      country: "CH",
    },
    expected: { owner: null, admin: null, member: 403 },
  },
  {
    name: "read the projects",
    path: `${orgApi}/projects`,
    expected: { owner: 200, admin: 200, member: 200 },
  },
  {
    // Not sent as an administrator: it would create the project.
    name: "create a project",
    path: `${orgApi}/projects`,
    method: "POST",
    body: {
      id: "role-check-project",
      name: "Role check",
      client: "",
      description: "",
      archived: false,
      issueSource: null,
    },
    expected: { owner: null, admin: null, member: 403 },
  },
  {
    name: "change a missing project",
    path: `${orgApi}/projects/missing-project`,
    method: "PUT",
    body: {
      id: "missing-project",
      name: "Missing",
      client: "",
      description: "",
      archived: false,
      issueSource: null,
    },
    expected: { owner: 404, admin: 404, member: 403 },
  },
  {
    name: "delete a missing project",
    path: `${orgApi}/projects/missing-project`,
    method: "DELETE",
    expected: { owner: 404, admin: 404, member: 403 },
  },
  {
    name: "add a task to a missing project",
    path: `${orgApi}/projects/missing-project/tasks`,
    method: "POST",
    body: { id: "role-check-task", name: "Task", done: false, issue: "" },
    expected: { owner: 404, admin: 404, member: 403 },
  },
  {
    name: "remove a missing task",
    path: `${orgApi}/projects/missing-project/tasks/missing-task`,
    method: "DELETE",
    expected: { owner: 404, admin: 404, member: 403 },
  },
  {
    name: "look up an issue",
    path: `${orgApi}/projects/issue-lookup`,
    method: "POST",
    body: { issue: "not an issue" },
    expected: { owner: 400, admin: 400, member: 403 },
  },
  {
    name: "list a missing project's tracker issues",
    path: `${orgApi}/projects/missing-project/issues`,
    expected: { owner: 404, admin: 404, member: 403 },
  },
  {
    name: "import issues into a missing project",
    path: `${orgApi}/projects/missing-project/import`,
    method: "POST",
    body: { issues: ["acme/pumps#1"] },
    expected: { owner: 404, admin: 404, member: 403 },
  },
  {
    name: "sync a missing project",
    path: `${orgApi}/projects/missing-project/sync`,
    method: "POST",
    expected: { owner: 404, admin: 404, member: 403 },
  },
  {
    name: "read the integrations",
    path: `${orgApi}/integrations`,
    expected: { owner: 200, admin: 200, member: 403 },
  },
  {
    // Not sent as an administrator: it would call GitHub.
    name: "connect GitHub",
    path: `${orgApi}/integrations/github`,
    method: "PUT",
    body: { token: "ghp_valid", timeZone: "UTC" },
    expected: { owner: null, admin: null, member: 403 },
  },
  {
    // Not sent as an administrator: it would remove a connection.
    name: "disconnect Jira",
    path: `${orgApi}/integrations/jira`,
    method: "DELETE",
    expected: { owner: null, admin: null, member: 403 },
  },
  {
    // Webhooks need no session; a wrong signature is refused for anyone.
    name: "deliver an unsigned webhook",
    path: "/api/webhooks/github/missing-integration",
    method: "POST",
    body: { action: "closed" },
    expected: { owner: 403, admin: 403, member: 403 },
  },
  {
    name: "read the audit log",
    path: `${orgApi}/audit`,
    expected: { owner: 200, admin: 200, member: 403 },
  },
  {
    name: "keep the web address",
    path: orgApi,
    method: "PATCH",
    body: { slug: "playwright-org" },
    expected: { owner: 200, admin: 200, member: 403 },
  },
  {
    name: "keep a team member's role",
    path: `${orgApi}/members/cover-member/role`,
    method: "PUT",
    body: { role: "member" },
    expected: { owner: 200, admin: 200, member: 403 },
  },
  {
    name: "demote the owner",
    path: `${orgApi}/members/playwright-admin/role`,
    method: "PUT",
    body: { role: "member" },
    expected: { owner: 404, admin: 404, member: 403 },
  },
  {
    name: "review a missing absence",
    path: `${orgApi}/absences/missing-absence/review`,
    method: "POST",
    body: { status: "approved" },
    expected: { owner: 404, admin: 404, member: 403 },
  },
  {
    name: "review a missing expense",
    path: `${orgApi}/expenses/missing-expense/review`,
    method: "POST",
    body: { status: "rejected", note: "" },
    expected: { owner: 404, admin: 404, member: 403 },
  },
  {
    name: "unlink a missing member",
    path: `${orgApi}/team/missing-member/unlink`,
    method: "POST",
    expected: { owner: 404, admin: 404, member: 403 },
  },
  {
    name: "change a colleague's schedule",
    path: `${orgApi}/team/missing-member/schedule`,
    method: "PUT",
    body: { rules: [], exceptions: [] },
    expected: { owner: 404, admin: 404, member: 403 },
  },
  {
    name: "transfer ownership to the owner",
    path: `${orgApi}/transfer-ownership`,
    method: "POST",
    body: { memberId: "playwright-admin" },
    expected: { owner: 400, admin: 403, member: 403 },
  },
  {
    // Not sent as the owner: it would succeed.
    name: "delete the organization",
    path: orgApi,
    method: "DELETE",
    expected: { owner: null, admin: 403, member: 403 },
  },
];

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

    test("the API allows and refuses by role", async ({ page }) => {
      const actual: Record<string, number> = {};
      const expected: Record<string, number> = {};
      for (const check of checks) {
        const status = check.expected[account.role];
        if (status === null) continue;
        expected[check.name] = status;
        actual[check.name] = await request(
          page,
          check.path,
          check.method,
          check.body,
        );
      }
      expect(actual).toEqual(expected);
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
  test("the API asks to sign in and the app shows sign-in", async ({
    page,
  }) => {
    await page.goto(org);
    await expect(
      page.getByRole("button", { name: "Continue with organization SSO" }),
    ).toBeVisible();
    const statuses: number[] = [];
    for (const path of [`${orgApi}/state`, `${orgApi}/audit`, "/api/orgs"])
      statuses.push(await request(page, path));
    expect(statuses).toEqual([401, 401, 401]);
  });
});
