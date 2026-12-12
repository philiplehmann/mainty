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
  await expect(
    page.getByRole("heading", { name: "Sign in to continue" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Continue with organization SSO" }),
  ).toBeVisible();
  await expect.poll(() => consoleErrors).toEqual([]);
});

test("REST endpoints return JSON through the Vite dev origin", {
  tag: "@member",
}, async ({ request }) => {
  for (const path of ["/api/session", `${orgApi}/state`, "/api/config"]) {
    const response = await request.get(path);
    expect(response.headers()["content-type"]).toContain("application/json");
    const body = await response.json();
    expect(body).toBeTruthy();
  }

  const stateResponse = await request.get(`${orgApi}/state`);
  expect(stateResponse.status()).toBe(401);
  expect(await stateResponse.text()).not.toMatch(/<!doctype html>/i);
  const orgsResponse = await request.get("/api/orgs");
  expect(orgsResponse.status()).toBe(401);
});

test("unknown routes show the app not-found page", { tag: "@member" }, async ({
  page,
}) => {
  await page.goto("/route-that-does-not-exist");
  await expect(
    page.getByRole("heading", { name: "Page not found" }),
  ).toBeVisible();
});

test("the seeded owner signs in and reaches the planner", {
  tag: "@owner",
}, async ({ page }) => {
  await signIn(page, "owner");
  await page.waitForURL("**/o/playwright-org");
  await expect(page.getByText("Owner", { exact: false }).first()).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Switch organization" }),
  ).toHaveValue("playwright-org");
  await expect(
    page.getByRole("combobox", { name: "Show plan for" }),
  ).toHaveValue("playwright-admin");

  const session = await call(page, "/api/session");
  expect(session.body.organizations).toEqual([
    {
      id: "playwright-org",
      name: "Playwright Org",
      slug: "playwright-org",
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
  await expect(
    page.getByText("Team member", { exact: false }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Show plan for" }),
  ).toHaveValue("playwright-member");
  await page
    .getByRole("combobox", { name: "Show plan for" })
    .selectOption("all");
  await expect(
    page.getByRole("combobox", { name: "Show plan for" }),
  ).toHaveValue("all");
  await expect(page.getByText("Other org secret task")).toHaveCount(0);

  const session = await call(page, "/api/session");
  expect(session.body.organizations).toEqual([
    {
      id: "playwright-org",
      name: "Playwright Org",
      slug: "playwright-org",
      role: "member",
      teamMemberId: "playwright-member",
    },
  ]);
  const org = await call(page, `${orgApi}/state`);
  const viewer = org.body.viewer as { isAdmin: boolean; teamMemberId: string };
  expect(viewer.isAdmin).toBe(false);
  expect(viewer.teamMemberId).toBe("playwright-member");

  // Another organization's data and admin actions stay out of reach.
  expect((await call(page, "/api/orgs/other-org/state")).status).toBe(404);
  expect(
    (
      await call(page, "/api/orgs/other-org/absences", "POST", {
        id: `cross-${Date.now()}`,
        memberId: "other-colleague",
        type: "other",
        startDate: "2027-01-01",
        endDate: "2027-01-01",
        startTime: null,
        endTime: null,
        note: "",
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await call(page, `${orgApi}/members/cover-member/role`, "PUT", {
        role: "admin",
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await call(page, `${orgApi}/transfer-ownership`, "POST", {
        memberId: "playwright-member",
      })
    ).status,
  ).toBe(403);
  expect((await call(page, orgApi, "DELETE")).status).toBe(403);
  await page.goto("/o/other-org");
  await expect(
    page.getByText(
      "This organization doesn’t exist or you’re not a member of it.",
    ),
  ).toBeVisible();
});

test("team members can record their own absence but cannot manage the roster", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.getByRole("link", { name: "Members" }).click();
  await expect(page.getByRole("heading", { name: "Members" })).toBeVisible();
  await expect(page.getByLabel("New member name")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Organization" })).toHaveCount(0);
  await page.getByRole("link", { name: "My absences" }).click();
  await page.waitForURL("**/members/playwright-member/absences");
  await page.getByRole("button", { name: "Request time off" }).click();

  const absenceCount = async () =>
    (
      (await call(page, `${orgApi}/state`)).body.state as {
        absences: unknown[];
      }
    ).absences.length;
  const before = await absenceCount();
  await page.locator('input[name="startDate"]').fill("2026-10-12");
  await page.locator('input[name="endDate"]').fill("2026-10-12");
  await expect(page.locator('input[name="memberId"]')).toHaveValue(
    "playwright-member",
  );
  const saveResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(`${orgApi}/absences`) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Send request" }).click();
  const saved = await saveResponse;
  expect(saved.status(), await saved.text()).toBe(200);
  await expect.poll(absenceCount).toBe(before + 1);

  const { state } = (await call(page, `${orgApi}/state`)).body as {
    state: { team: { id: string; email: string; role: string }[] };
  };
  const person = state.team.find((member) => member.id === "playwright-member");
  if (!person) throw new Error("Seeded member is missing.");
  person.email = "attacker@example.com";
  expect((await call(page, `${orgApi}/state`, "PUT", state)).status).toBe(403);
  person.email = "member@example.com";
  person.role = "owner";
  expect((await call(page, `${orgApi}/state`, "PUT", state)).status).toBe(403);
});

test("any user can create an organization and becomes its owner", {
  tag: "@owner",
}, async ({ page }) => {
  await signIn(page, "member");
  await page
    .getByRole("combobox", { name: "Switch organization" })
    .selectOption("__choose");
  await expect(
    page.getByRole("heading", { name: "Choose an organization" }),
  ).toBeVisible();
  const stamp = Date.now();
  const name = `Member Org ${stamp}`;
  const slug = `member-org-${stamp}`;
  await page.getByLabel("New organization").fill(name);
  await page.getByRole("button", { name: "Create" }).click();
  await page.waitForURL(`**/o/${slug}`);
  await expect(page.getByText("Owner", { exact: false }).first()).toBeVisible();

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
  await page.getByRole("link", { name: "Organization" }).click();
  const address = page.getByLabel("Organization web address");
  await address.fill("playwright-org");
  await page.getByRole("button", { name: "Change address" }).click();
  await expect(
    page.getByText("That web address is already taken."),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`/o/${slug}/settings`);
  const moved = `${slug}-moved`;
  await address.fill(moved);
  await page.getByRole("button", { name: "Change address" }).click();
  await page.waitForURL(`**/o/${moved}/settings`);
  await expect(page.getByText("Web address changed.")).toBeVisible();
  expect((await call(page, `/api/orgs/${slug}/state`)).status).toBe(404);
  expect((await call(page, `/api/orgs/${moved}/state`)).status).toBe(200);

  page.once("dialog", (dialog) => dialog.accept(name));
  await page.getByRole("button", { name: "Delete organization" }).click();
  await expect(
    page.getByRole("heading", { name: "Choose an organization" }),
  ).toBeVisible();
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
  await page.getByRole("link", { name: "Members" }).click();
  await page.getByRole("link", { name: "Open Playwright Member" }).click();
  page.once("dialog", (confirm) => void confirm.accept());
  await page
    .getByRole("combobox", { name: "Playwright Member role" })
    .selectOption("admin");
  await expect(
    page.getByText("Playwright Member is now an administrator."),
  ).toBeVisible();

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("link", { name: "Organization" }).click();
  await page
    .getByRole("combobox", { name: "New owner" })
    .selectOption("playwright-member");
  await page.getByRole("button", { name: "Transfer ownership" }).click();
  await expect(
    page.getByText("Playwright Member now owns the organization."),
  ).toBeVisible();
  await expect(page.getByText(/ · Administrator$/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Delete organization" }),
  ).toHaveCount(0);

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
  await page.getByRole("link", { name: "Organization" }).click();
  const organizationName = async () =>
    (
      (await call(page, "/api/session")).body.organizations as {
        name: string;
      }[]
    )[0]?.name;
  const rename = async (name: string) => {
    await page.getByLabel("Organization name").fill(name);
    await page.getByRole("button", { name: "Rename" }).click();
    await expect(page.getByText("Organization renamed.")).toBeVisible();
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
  const toggle = async (name: string) => {
    const saved = member.waitForResponse(
      (response) =>
        response.url().endsWith(`${orgApi}/state`) &&
        response.request().method() === "PUT",
    );
    await member.getByRole("button", { name }).first().click();
    const response = await saved;
    expect(response.status(), await response.text()).toBe(200);
  };
  await toggle("Mark complete");
  await toggle("Mark incomplete");
  await member.close();

  await call(admin, `${orgApi}/absences/${absenceId}`, "DELETE");
  await admin.close();
});
