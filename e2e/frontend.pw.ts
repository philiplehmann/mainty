import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth";

const orgApi = "/api/orgs/playwright-org";

/** Calls the API from the signed-in page and returns the status and JSON body. */
function call(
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
      return {
        status: response.status,
        body: await response.json().catch(() => ({})),
      };
    },
    { path, method, body },
  );
}

test("loads the planner shell and renders sign-in when unauthenticated", {
  tag: "@member",
}, async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => consoleErrors.push(error.message));

  await page.goto("/");
  await expect(page.getByTestId("page-title")).toHaveText(
    "Sign in to continue",
  );
  await expect(page.getByTestId("sign-in-sso")).toHaveText(
    "Continue with organization SSO",
  );
  await expect.poll(() => consoleErrors).toEqual([]);
});

test("unknown routes show the app not-found page", { tag: "@member" }, async ({
  page,
}) => {
  await page.goto("/route-that-does-not-exist");
  await expect(page.getByTestId("page-title")).toHaveText("Page not found");
});

test("the seeded owner signs in and reaches the planner", {
  tag: "@owner",
}, async ({ page }) => {
  await signIn(page, "owner");
  await page.waitForURL("**/o/playwright-org");
  await expect(page.getByTestId("nav-my-profile-role")).toHaveText("Owner");
  await expect(page.getByTestId("org-switcher")).toHaveValue("playwright-org");
  await expect(page.getByTestId("plan-member")).toHaveValue("playwright-admin");

  const session = await call(page, "/api/session");
  expect(session.body.organizations).toEqual([
    {
      id: "playwright-org",
      name: "Playwright Org",
      slug: "playwright-org",
      logoFileId: null,
      role: "owner",
      teamMemberId: "playwright-admin",
    },
  ]);
  const org = await call(page, `${orgApi}/state`);
  expect((org.body.viewer as { isAdmin: boolean }).isAdmin).toBe(true);
});

test("verified roster email links the member to their organization only", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.waitForURL("**/o/playwright-org");
  await expect(page.getByTestId("nav-my-profile-role")).toHaveText(
    "Team member",
  );
  const planFor = page.getByTestId("plan-member");
  await expect(planFor).toHaveValue("playwright-member");
  await planFor.selectOption("all");
  await expect(planFor).toHaveValue("all");
  await expect(
    page.getByTestId("occurrence-Other org secret task"),
  ).toHaveCount(0);
  await expect(page.getByTestId("org-shell")).not.toContainText(
    "Other org secret task",
  );

  const session = await call(page, "/api/session");
  expect(session.body.organizations).toEqual([
    {
      id: "playwright-org",
      name: "Playwright Org",
      slug: "playwright-org",
      logoFileId: null,
      role: "member",
      teamMemberId: "playwright-member",
    },
  ]);
  const org = await call(page, `${orgApi}/state`);
  const viewer = org.body.viewer as { isAdmin: boolean; teamMemberId: string };
  expect(viewer.isAdmin).toBe(false);
  expect(viewer.teamMemberId).toBe("playwright-member");

  // Another organization stays out of reach.
  await page.goto("/o/other-org");
  await expect(page.getByTestId("org-unavailable-error")).toHaveText(
    "This organization doesn’t exist or you’re not a member of it.",
  );
});

test("team members can record their own absence but cannot manage the roster", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.getByTestId("nav-members").click();
  await expect(page.getByTestId("page-title")).toHaveText("Members");
  await expect(page.getByTestId("member-new-name")).toHaveCount(0);
  await expect(page.getByTestId("nav-settings")).toHaveCount(0);
  const absencesLink = page.getByTestId("nav-absences");
  await expect(absencesLink).toHaveText("My absences");
  await absencesLink.click();
  await page.waitForURL("**/members/playwright-member/absences");
  const request = page.getByTestId("absence-new");
  await expect(request).toHaveText("Request time off");
  await request.click();

  const absenceCount = async () =>
    (
      (await call(page, `${orgApi}/state`)).body.state as {
        absences: unknown[];
      }
    ).absences.length;
  const before = await absenceCount();
  const dialog = page.getByTestId("absence-dialog");
  await dialog.getByTestId("date-range-start").fill("2026-10-12");
  await dialog.getByTestId("date-range-end").fill("2026-10-12");
  await expect(dialog.getByTestId("absence-form-member")).toHaveValue(
    "playwright-member",
  );
  const saveResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(`${orgApi}/absences`) &&
      response.request().method() === "POST",
  );
  const send = dialog.getByTestId("absence-form-save");
  await expect(send).toHaveText("Send request");
  await send.click();
  const saved = await saveResponse;
  expect(saved.status(), await saved.text()).toBe(200);
  await expect.poll(absenceCount).toBe(before + 1);
});

test("any user can create an organization and becomes its owner", {
  tag: "@owner",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.getByTestId("org-switcher").selectOption("__choose");
  await expect(page.getByTestId("page-title")).toHaveText(
    "Choose an organization",
  );
  const stamp = Date.now();
  const name = `Member Org ${stamp}`;
  const slug = `member-org-${stamp}`;
  await page.getByTestId("org-create-name").fill(name);
  await page.getByTestId("org-create").click();
  await page.waitForURL(`**/o/${slug}`);
  await expect(page.getByTestId("nav-my-profile-role")).toHaveText("Owner");

  const own = await call(page, `/api/orgs/${slug}/state`);
  const ownState = own.body.state as {
    team: { email: string; role: string; accountLinked: boolean }[];
    tasks: unknown[];
  };
  expect(ownState.tasks).toEqual([]);
  expect(ownState.team).toHaveLength(1);
  expect(ownState.team[0]).toMatchObject({
    email: "member@example.com",
    role: "owner",
    accountLinked: true,
  });
  // The member is still only a team member in the organization they were added to.
  const session = await call(page, "/api/session");
  expect(
    (session.body.organizations as { slug: string; role: string }[]).map(
      (organization) => [organization.slug, organization.role],
    ),
  ).toEqual(
    expect.arrayContaining([
      ["playwright-org", "member"],
      [slug, "owner"],
    ]),
  );

  // The owner can change the web address; taken addresses are refused.
  await page.getByTestId("nav-settings").click();
  const address = page.getByTestId("org-slug");
  await address.fill("playwright-org");
  await page.getByTestId("org-slug-change").click();
  await expect(page.getByTestId("org-slug-error")).toHaveText(
    "That web address is already taken.",
  );
  expect(new URL(page.url()).pathname).toBe(`/o/${slug}/settings`);
  const moved = `${slug}-moved`;
  await address.fill(moved);
  await page.getByTestId("org-slug-change").click();
  await page.waitForURL(`**/o/${moved}/settings`);
  await expect(page.getByTestId("toast")).toHaveText("Web address changed.");
  expect((await call(page, `/api/orgs/${slug}/state`)).status).toBe(404);
  expect((await call(page, `/api/orgs/${moved}/state`)).status).toBe(200);

  page.once("dialog", (dialog) => dialog.accept(name));
  await page.getByTestId("delete-organization").click();
  await expect(page.getByTestId("page-title")).toHaveText(
    "Choose an organization",
  );
  expect((await call(page, `/api/orgs/${moved}/state`)).status).toBe(404);
});

test("the owner changes roles and transfers ownership", {
  tag: "@owner",
}, async ({ page }) => {
  await signIn(page, "owner");
  await page.waitForURL("**/o/playwright-org");

  // The owner's email can change (they stay linked); other linked emails stay locked.
  const withEmail = async (memberId: string, email: string) => {
    const { state } = (await call(page, `${orgApi}/state`)).body as {
      state: { team: { id: string; email: string | null }[] };
    };
    const member = state.team.find((person) => person.id === memberId);
    if (member) member.email = email;
    return call(page, `${orgApi}/state`, "PUT", state);
  };
  const renamed = await withEmail("playwright-admin", "owner@example.com");
  expect(renamed.status).toBe(200);
  expect(
    (
      renamed.body.state as { team: { id: string; accountLinked: boolean }[] }
    ).team.find((person) => person.id === "playwright-admin")?.accountLinked,
  ).toBe(true);
  expect(
    (await withEmail("playwright-member", "other@example.com")).status,
  ).toBe(403);
  expect(
    (await withEmail("playwright-admin", "admin@example.com")).status,
  ).toBe(200);

  await page.reload();
  await page.getByTestId("nav-members").click();
  await page.getByTestId("member-card-playwright-member").click();
  page.once("dialog", (confirm) => void confirm.accept());
  await page.getByTestId("member-role").selectOption("admin");
  await expect(page.getByTestId("toast")).toHaveText(
    "Playwright Member is now an administrator.",
  );

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("new-owner").selectOption("playwright-member");
  await page.getByTestId("transfer-ownership").click();
  await expect(page.getByTestId("toast")).toHaveText(
    "Playwright Member now owns the organization.",
  );
  await expect(page.getByTestId("header-viewer")).toHaveText(
    / · Administrator$/,
  );
  await expect(page.getByTestId("delete-organization")).toHaveCount(0);

  // Hand ownership back so the other tests keep their seeded roles.
  await page.context().clearCookies();
  await signIn(page, "member");
  expect(
    (
      await call(page, `${orgApi}/transfer-ownership`, "POST", {
        memberId: "playwright-admin",
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call(page, `${orgApi}/members/playwright-member/role`, "PUT", {
        role: "member",
      })
    ).status,
  ).toBe(200);
});

test("an administrator renames the organization", {
  tag: "@admin",
}, async ({ page }) => {
  await signIn(page, "admin");
  await page.getByTestId("nav-settings").click();
  const organizationName = async () =>
    (
      (await call(page, "/api/session")).body.organizations as {
        name: string;
      }[]
    )[0]?.name;
  const rename = async (name: string) => {
    await page.getByTestId("org-name").fill(name);
    await page.getByTestId("org-rename").click();
    await expect(page.getByTestId("toast")).toHaveText("Organization renamed.");
    await expect.poll(organizationName).toBe(name);
  };
  await rename("Playwright Org Renamed");
  // Restore the seeded name for the other tests.
  await rename("Playwright Org");
});

test("a team member completes a task while a colleague is away", {
  tag: "@member",
}, async ({ browser }) => {
  // The colleague's absence is in the plan, but the member may only send their own.
  const absenceId = `colleague-away-${Date.now()}`;
  const admin = await browser.newPage();
  await signIn(admin, "admin");
  expect(
    (
      await call(admin, `${orgApi}/absences`, "POST", {
        id: absenceId,
        memberId: "cover-member",
        type: "vacation",
        startDate: "2031-05-05",
        endDate: "2031-05-05",
        startTime: null,
        endTime: null,
        note: "",
      })
    ).status,
  ).toBe(200);

  const member = await browser.newPage();
  await signIn(member, "member");
  await member.goto("/o/playwright-org");
  const toggle = async (testId: string) => {
    const saved = member.waitForResponse(
      (response) =>
        response.url().endsWith(`${orgApi}/state`) &&
        response.request().method() === "PUT",
    );
    await member.getByTestId(testId).first().click();
    const response = await saved;
    expect(response.status(), await response.text()).toBe(200);
  };
  await toggle("occurrence-mark-complete");
  await toggle("occurrence-mark-incomplete");
  await member.close();

  await call(admin, `${orgApi}/absences/${absenceId}`, "DELETE");
  await admin.close();
});
