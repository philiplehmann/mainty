import { expect, type Page, test } from "@playwright/test";
import { accounts, signIn } from "./auth";

/**
 * Organizations choose their features, and administrators turn single
 * features on or off per member. Runs in its own organization so the
 * seeded one keeps every feature.
 */

function api(page: Page, path: string, method = "GET", body?: unknown) {
  return page.evaluate(
    async ({ path, method, body }) => {
      const response = await fetch(path, {
        method,
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return {
        status: response.status,
        body: (await response.json().catch(() => ({}))) as Record<
          string,
          unknown
        >,
      };
    },
    { path, method, body },
  );
}

test("features follow the organization and per-member overrides @owner", async ({
  page,
  browser,
}) => {
  await signIn(page, "owner");
  const created = await api(page, "/api/orgs", "POST", {
    name: `Features ${Date.now()}`,
  });
  const { slug } = created.body.organization as { slug: string };
  const orgApi = `/api/orgs/${slug}`;
  try {
    const { body: loaded } = await api(page, `${orgApi}/state`);
    const schedule = (loaded.state as { team: { schedule: unknown }[] }).team[0]
      ?.schedule;
    const added = await api(page, `${orgApi}/team`, "POST", {
      id: `features-member-${Date.now()}`,
      name: "Feature Member",
      email: accounts.member.email,
      active: true,
      schedule,
      weeklyHours: null,
      vacationDays: null,
    });
    expect(added.status).toBe(200);
    const memberId = (
      added.body.state as { team: { id: string; email: string | null }[] }
    ).team.find((person) => person.email === accounts.member.email)?.id;
    expect(memberId).toBeTruthy();

    // The organization keeps time tracking and expenses only.
    await page.goto(`/o/${slug}/settings`);
    for (const feature of ["planning", "teams", "absences", "projects"])
      await page.getByTestId(`org-feature-${feature}`).uncheck();
    await page.getByTestId("org-features-save").click();
    await expect(page.getByTestId("toast")).toHaveText("Features saved.");
    const settings = await api(page, `${orgApi}/features`);
    expect(settings.body.features).toEqual(["time", "expenses"]);

    // The owner's navigation follows.
    await expect(page.getByTestId("nav-plan")).toHaveCount(0);
    await expect(page.getByTestId("nav-time")).toBeVisible();

    // The member gets absences on top, but no expenses.
    await page.goto(`/o/${slug}/members/${memberId}`);
    await page.getByTestId("member-feature-absences").selectOption("on");
    await expect(page.getByTestId("member-feature-absences")).toHaveValue("on");
    await page.getByTestId("member-feature-expenses").selectOption("off");
    await expect
      .poll(async () => (await api(page, `${orgApi}/features`)).body.overrides)
      .toEqual({
        [memberId as string]: { enabled: ["absences"], disabled: ["expenses"] },
      });
    // The owner reviews the member's absences, so they get them too.
    await expect(page.getByTestId("nav-absences")).toContainText(
      "Absence requests",
    );
    // Contradicting overrides are refused.
    expect(
      (
        await api(page, `${orgApi}/members/${memberId}/features`, "PUT", {
          enabled: ["time"],
          disabled: ["time"],
        })
      ).status,
    ).toBe(400);

    const memberContext = await browser.newContext();
    const member = await memberContext.newPage();
    try {
      await signIn(member, "member");
      // Without the plan, the organization opens on time tracking.
      await member.goto(`/o/${slug}`);
      await member.waitForURL(`**/o/${slug}/time`);
      await expect(member.getByTestId("nav-absences")).toContainText(
        "My absences",
      );
      await expect(member.getByTestId("nav-expenses")).toHaveCount(0);
      await expect(member.getByTestId("nav-teams")).toHaveCount(0);
      await member.goto(`/o/${slug}/expenses`);
      await member.waitForURL(`**/o/${slug}/time`);
    } finally {
      await memberContext.close();
    }
  } finally {
    await api(page, orgApi, "DELETE");
  }
});
