import { expect, test } from "@playwright/test";
import { signIn } from "./auth";

// Regression tests for the findings of the 2026-11-30 security audit.

test("signed-in users can neither rename themselves nor register SSO providers", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  const statuses = await page.evaluate(async () => {
    const post = (path: string, body: unknown) =>
      fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).then((response) => response.status);
    return {
      rename: await post("/api/auth/update-user", { name: "Playwright Admin" }),
      registerProvider: await post("/api/auth/sso/register", {
        providerId: "audit-probe",
        issuer: "https://idp.invalid",
        domain: "probe.invalid",
        oidcConfig: {
          clientId: "a",
          clientSecret: "b",
          skipDiscovery: true,
          authorizationEndpoint: "https://idp.invalid/a",
          tokenEndpoint: "https://idp.invalid/t",
          jwksEndpoint: "https://idp.invalid/j",
        },
      }),
    };
  });
  expect(statuses).toEqual({ rename: 404, registerProvider: 403 });
});

test("unlinking an account revokes the calendar feed URL it was given", {
  tag: "@admin",
}, async ({ browser }) => {
  const member = await browser.newPage();
  await signIn(member, "member");
  const feedPath = () =>
    member.evaluate(async () => {
      const response = await fetch("/api/orgs/playwright-org/calendar-link");
      const { url } = (await response.json()) as { url: string };
      return new URL(url).pathname;
    });
  const feedStatus = (path: string) =>
    member.evaluate(
      (feed) => fetch(feed).then((response) => response.status),
      path,
    );
  const issued = await feedPath();
  expect(await feedStatus(issued)).toBe(200);

  const admin = await browser.newPage();
  await signIn(admin, "admin");
  const unlinked = await admin.evaluate(() =>
    fetch("/api/orgs/playwright-org/team/playwright-member/unlink", {
      method: "POST",
    }).then((response) => response.status),
  );
  expect(unlinked).toBe(200);
  await admin.close();

  expect(await feedStatus(issued)).toBe(404);

  // The next session check re-links the verified email; the account gets a new URL.
  await member.evaluate(() => fetch("/api/session"));
  const reissued = await feedPath();
  expect(reissued).not.toBe(issued);
  expect(await feedStatus(reissued)).toBe(200);
  await member.close();
});

test("plan saves cannot invent occurrence records or grow without bound", {
  tag: "@admin",
}, async ({ browser }) => {
  const savePlan = (page: import("@playwright/test").Page, patch: string) =>
    page.evaluate(async (code) => {
      const { state } = await fetch("/api/orgs/playwright-org/state").then(
        (response) => response.json(),
      );
      const change = new Function("state", code) as (
        value: Record<string, unknown>,
      ) => Record<string, unknown>;
      const response = await fetch("/api/orgs/playwright-org/state", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change(state)),
      });
      return response.status;
    }, patch);

  const member = await browser.newPage();
  await signIn(member, "member");
  expect({
    // A record with nothing in it is not a completed occurrence.
    emptyRecord: await savePlan(
      member,
      `return { ...state, occurrences: { ...state.occurrences, "daily-check:2026-06-02": {} } };`,
    ),
    // The evening check only runs on Mondays; 2026-12-01 is a Tuesday.
    notScheduled: await savePlan(
      member,
      `return { ...state, occurrences: { ...state.occurrences, "evening-check:2026-12-01": { completed: true } } };`,
    ),
  }).toEqual({ emptyRecord: 403, notScheduled: 403 });
  await member.close();

  const admin = await browser.newPage();
  await signIn(admin, "admin");
  expect({
    farPast: await savePlan(
      admin,
      `return { ...state, occurrences: { ...state.occurrences, "daily-check:1990-01-01": { completed: true } } };`,
    ),
    oversizedTeam: await savePlan(
      admin,
      `const extra = Array.from({ length: 201 }, (_, index) => ({ ...state.team[0], id: "bulk-" + index, email: null, accountLinked: false, role: "member" }));
			return { ...state, team: [...state.team, ...extra] };`,
    ),
  }).toEqual({ farPast: 400, oversizedTeam: 422 });
  await admin.close();
});

test("a plan save must be based on the latest revision", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  const statuses = await page.evaluate(async () => {
    const { state } = await fetch("/api/orgs/playwright-org/state").then(
      (response) => response.json(),
    );
    const save = (revision: number) =>
      fetch("/api/orgs/playwright-org/state", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...state, revision }),
      }).then((response) => response.status);
    return {
      ahead: await save(state.revision + 1),
      behind: await save(Math.max(0, state.revision - 1)),
    };
  });
  expect(statuses).toEqual({ ahead: 409, behind: 409 });
});

test("resetting the calendar link retires the old one", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.getByRole("link", { name: /My profile/ }).click();
  const field = page.getByRole("textbox", {
    name: "Calendar subscription URL",
  });
  await expect(field).toHaveValue(/^http/);
  const before = await field.inputValue();
  const feedStatus = (url: string) =>
    page.evaluate(
      (path) => fetch(path).then((response) => response.status),
      new URL(url).pathname,
    );

  page.once("dialog", (confirm) => void confirm.accept());
  await page.getByRole("button", { name: "Reset link" }).click();
  await expect(
    page.getByText("New calendar link created. The old link no longer works."),
  ).toBeVisible();
  await expect(field).not.toHaveValue(before);
  expect(await feedStatus(before)).toBe(404);
  expect(await feedStatus(await field.inputValue())).toBe(200);
});
