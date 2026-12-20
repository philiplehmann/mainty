import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth";

/**
 * Administrators add a region, import its public holidays, pick the days that
 * apply, add their own and assign members. Runs in its own organization so
 * the seeded one keeps no public holidays. OpenHolidays is the app's test
 * stand-in (see `OPENHOLIDAYS_URL` in compose.test.yaml).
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

test("regions import, pick and assign public holidays @owner", async ({
  page,
}) => {
  await signIn(page, "owner");
  const created = await api(page, "/api/orgs", "POST", {
    name: `Holidays ${Date.now()}`,
  });
  const { slug } = created.body.organization as { slug: string };
  const orgApi = `/api/orgs/${slug}`;
  const memberId = `holiday-member-${Date.now()}`;
  const year = new Date().getFullYear();
  try {
    const { body: loaded } = await api(page, `${orgApi}/state`);
    const schedule = (loaded.state as { team: { schedule: unknown }[] }).team[0]
      ?.schedule;
    const added = await api(page, `${orgApi}/team`, "POST", {
      id: memberId,
      name: "Holiday Member",
      email: null,
      active: true,
      schedule,
      weeklyHours: 40,
      vacationDays: 25,
    });
    expect(added.status).toBe(200);

    await page.goto(`/o/${slug}/holidays`);
    await expect(page.getByTestId("holidays-empty")).toBeVisible();
    await page.getByTestId("holidays-new").click();
    const dialog = page.getByTestId("holidays-dialog");
    await dialog.getByTestId("holidays-name-input").fill("Aarau");
    await dialog
      .getByTestId("holidays-provider-input")
      .selectOption("openholidays");
    await dialog.getByTestId("holidays-country-input").selectOption("CH");
    await dialog
      .getByTestId("holidays-region-input")
      .selectOption("CH-AG-AA-AA");
    await dialog.getByRole("checkbox", { name: "Holiday Member" }).check();
    await dialog.getByTestId("holidays-save").click();

    // The year's public holidays from the source come preselected.
    const days = page.getByTestId("holidays-year-dialog");
    await expect(days.getByTestId("holidays-year-label")).toHaveText(
      String(year),
    );
    await expect(days.getByTestId("holidays-preselected")).toBeVisible();
    for (const date of ["01-01", "01-02", "08-01", "12-25"])
      await expect(
        days.getByTestId(`holidays-pick-${year}-${date}`),
      ).toBeChecked();
    // Berchtold's Day doesn't apply here; Maienzug is a local holiday.
    await days.getByTestId(`holidays-pick-${year}-01-02`).uncheck();
    await days.getByTestId("holidays-own-date-input").fill(`${year}-06-11`);
    await days.getByTestId("holidays-own-name-input").fill("Maienzug");
    await days.getByTestId("holidays-own-add").click();
    await expect(days.getByTestId(`holidays-row-${year}-06-11`)).toContainText(
      "Own day",
    );
    await days.getByTestId("holidays-year-save").click();
    await expect(days).toBeHidden();

    const card = page.getByTestId("holidays-card-Aarau");
    await expect(card.getByTestId("holidays-count")).toHaveText(
      `4 public holidays in ${year}`,
    );
    await expect(card.getByTestId(`holidays-member-${memberId}`)).toHaveText(
      "Holiday Member",
    );

    const { body } = await api(page, `${orgApi}/state`);
    const state = body.state as {
      holidayCalendars: { holidays: { date: string; custom: boolean }[] }[];
      team: { id: string; holidayCalendarId: string | null }[];
    };
    expect(
      state.holidayCalendars[0]?.holidays.map((holiday) => [
        holiday.date,
        holiday.custom,
      ]),
    ).toEqual([
      [`${year}-01-01`, false],
      [`${year}-06-11`, true],
      [`${year}-08-01`, false],
      [`${year}-12-25`, false],
    ]);

    // The member's page shows their region.
    await page.goto(`/o/${slug}/members/${memberId}`);
    await expect(page.getByTestId("member-details-holidays-input")).toHaveValue(
      present(
        state.team.find((member) => member.id === memberId)?.holidayCalendarId,
      ),
    );
  } finally {
    await api(page, orgApi, "DELETE");
  }
});

function present<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("Missing value.");
  return value;
}
