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
    const features = page.getByRole("form", { name: "Organization features" });
    for (const label of ["Maintenance plan", "Teams", "Absences", "Projects"])
      await features
        .getByRole("checkbox", { name: new RegExp(`^${label}`) })
        .uncheck();
    await features.getByRole("button", { name: "Save features" }).click();
    await expect(page.getByText("Features saved.")).toBeVisible();
    const settings = await api(page, `${orgApi}/features`);
    expect(settings.body.features).toEqual(["time", "expenses"]);

    // The owner's navigation follows.
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("link", { name: "Plan ahead" })).toHaveCount(0);
    await expect(
      nav.getByRole("link", { name: "Time tracking" }),
    ).toBeVisible();

    // The member gets absences on top, but no expenses.
    await page.goto(`/o/${slug}/members/${memberId}`);
    await page
      .getByLabel("Absences for Feature Member")
      .selectOption({ label: "On" });
    await expect(page.getByLabel("Absences for Feature Member")).toHaveValue(
      "on",
    );
    await page
      .getByLabel("Expenses for Feature Member")
      .selectOption({ label: "Off" });
    await expect
      .poll(async () => (await api(page, `${orgApi}/features`)).body.overrides)
      .toEqual({
        [memberId as string]: { enabled: ["absences"], disabled: ["expenses"] },
      });
    // The owner reviews the member's absences, so they get them too.
    await expect(
      nav.getByRole("link", { name: "Absence requests" }),
    ).toBeVisible();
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
      const memberNav = member.getByRole("navigation", {
        name: "Main navigation",
      });
      await expect(
        memberNav.getByRole("link", { name: "My absences" }),
      ).toBeVisible();
      await expect(
        memberNav.getByRole("link", { name: "Expenses" }),
      ).toHaveCount(0);
      await expect(memberNav.getByRole("link", { name: "Teams" })).toHaveCount(
        0,
      );
      await member.goto(`/o/${slug}/expenses`);
      await member.waitForURL(`**/o/${slug}/time`);

      // The API refuses what the member doesn't have.
      expect((await api(member, `${orgApi}/expenses`)).status).toBe(403);
      expect(
        (await api(member, `${orgApi}/plan?start=2026-01-05&weeks=1`)).status,
      ).toBe(403);
      expect((await api(member, `${orgApi}/projects`)).status).toBe(403);
      const state = await api(member, `${orgApi}/state`);
      expect(state.status).toBe(200);
      expect((state.body.viewer as { features: string[] }).features).toEqual([
        "absences",
        "time",
      ]);
      // Only administrators choose features.
      expect(
        (
          await api(member, `${orgApi}/members/${memberId}/features`, "PUT", {
            enabled: ["expenses"],
            disabled: [],
          })
        ).status,
      ).toBe(403);
    } finally {
      await memberContext.close();
    }
  } finally {
    await api(page, orgApi, "DELETE");
  }
});
