import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth";

const memberId = "playwright-member";
const dailyTask = "Daily availability check";
const eveningTask = "Evening check";

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

const today = new Date().toISOString().slice(0, 10);
const thisMonday = addDays(
  today,
  -((new Date(`${today}T00:00:00.000Z`).getUTCDay() + 6) % 7),
);

/** Monday of the week `offset` weeks after the current one. */
function weekStart(offset: number): string {
  return addDays(thisMonday, offset * 7);
}

function format(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", options).format(
    new Date(`${date}T12:00:00`),
  );
}

function absenceName(type: string, start: string, end: string): string {
  return `Playwright Member · ${type} · ${format(start, { month: "short", day: "numeric" })} – ${format(end, { month: "short", day: "numeric", year: "numeric" })}`;
}

/** Restores the default Mon–Fri, all-day schedule through the API. */
async function resetSchedule(page: Page) {
  const status = await page.evaluate(async (id) => {
    const response = await fetch(
      `/api/orgs/playwright-org/team/${id}/schedule`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rules: [
            {
              id: "weekly",
              weekdays: [0, 1, 2, 3, 4],
              startTime: null,
              endTime: null,
              intervalWeeks: 1,
              startDate: "2000-01-03",
              endDate: null,
            },
          ],
          exceptions: [],
        }),
      },
    );
    return response.status;
  }, memberId);
  expect(status).toBe(200);
  await page.reload();
  await expect(page.getByTestId("sign-out")).toBeVisible();
}

const memberPage = `/o/playwright-org/members/${memberId}`;

/** The member's profile and settings page. */
async function openMember(page: Page, id = memberId) {
  await page.goto(`/o/playwright-org/members/${id}`);
  await expect(page.getByTestId("member-tab-profile")).toBeVisible();
}

/** Opens the member's absences and the dialog to add one; returns its form. */
async function newAbsence(page: Page) {
  await page.goto(`${memberPage}/absences`);
  const add = page.getByTestId("absence-new");
  await expect(add).toHaveText(/^(Record absence|Request time off)$/);
  await add.click();
  return page.getByTestId("absence-dialog").getByTestId("absence-form");
}

/**
 * The card of the member's absence starting on `startDate`, found by its ID
 * through the API. Its accessible name (who, reason, dates and hours) is
 * checked by the caller.
 */
async function absenceCard(page: Page, startDate: string) {
  const ids = await page.evaluate(
    async ({ id, startDate }) => {
      const response = await fetch("/api/orgs/playwright-org/state");
      const { state } = (await response.json()) as {
        state: {
          absences: { id: string; memberId: string; startDate: string }[];
        };
      };
      return state.absences
        .filter(
          (absence) =>
            absence.memberId === id && absence.startDate === startDate,
        )
        .map((absence) => absence.id);
    },
    { id: memberId, startDate },
  );
  expect(ids).toHaveLength(1);
  return page.getByTestId(`absence-card-${ids[0]}`);
}

async function openAbsences(page: Page) {
  await page.goto(`${memberPage}/absences`);
}

async function openWeek(page: Page, offset: number) {
  await page.getByTestId("nav-plan").click();
  await page.getByTestId("plan-member").selectOption("all");
  await page.getByTestId("plan-week").selectOption(weekStart(offset));
}

function occurrence(page: Page, date: string, task: string) {
  return page.getByTestId(`plan-day-${date}`).getByTestId(`occurrence-${task}`);
}

async function expectAssignee(
  page: Page,
  date: string,
  task: string,
  name: string,
) {
  // Every role sees who does the task; only administrators can change it.
  await expect(occurrence(page, date, task)).toContainText(
    `Assigned to ${name}`,
  );
}

async function openOwnSchedule(page: Page) {
  await openMember(page);
  await page.getByTestId("schedule-edit").click();
  const dialog = page.getByTestId("schedule-dialog");
  await expect(dialog).toHaveAccessibleName(
    "Working schedule · Playwright Member",
  );
  return dialog;
}

test("an administrator records military service and the plan shows typed cover", {
  tag: "@admin",
}, async ({ page }) => {
  await signIn(page, "admin");
  await resetSchedule(page);
  const wednesday = addDays(weekStart(2), 2);

  const form = await newAbsence(page);
  await expect(form.getByTestId("absence-form-member")).toHaveValue(memberId);
  await form.getByTestId("absence-form-type-input").selectOption("military");
  await form.getByTestId("date-range-start").fill(wednesday);
  await form.getByTestId("date-range-end").fill(wednesday);
  await form.getByTestId("absence-form-note-input").fill("Refresher course");
  const save = form.getByTestId("absence-form-save");
  await expect(save).toHaveText("Add absence");
  await save.click();
  await expect(page.getByTestId("toast")).toHaveText("Absence recorded.");
  const row = await absenceCard(page, wednesday);
  await expect(row).toHaveAccessibleName(
    absenceName("Military / civil service", wednesday, wednesday),
  );
  await expect(row).toContainText("Refresher course");
  // Absences recorded by an administrator need no approval.
  await expect(row).toContainText("Approved by Playwright Manager");

  await openWeek(page, 2);
  await expect(occurrence(page, wednesday, dailyTask)).toContainText(
    "Covering for Playwright Member · Military / civil service",
  );
  await expectAssignee(page, wednesday, dailyTask, "Cover Colleague");
  await expectAssignee(
    page,
    addDays(wednesday, -1),
    dailyTask,
    "Playwright Member",
  );
});

test("a team member records a sick day, changes it to a holiday and removes it", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await resetSchedule(page);
  const tuesday = addDays(weekStart(3), 1);
  const wednesday = addDays(tuesday, 1);

  page.on("dialog", (dialog) => void dialog.accept());
  const form = await newAbsence(page);
  await form.getByTestId("absence-form-type-input").selectOption("sick");
  await form.getByTestId("date-range-start").fill(tuesday);
  await form.getByTestId("date-range-end").fill(tuesday);
  const send = form.getByTestId("absence-form-save");
  await expect(send).toHaveText("Send request");
  await send.click();
  await expect(page.getByTestId("toast")).toHaveText(
    "Absence requested; an administrator will review it.",
  );
  // Editing keeps the absence's ID, so the same card shows the new reason and dates.
  const holidayRow = await absenceCard(page, tuesday);
  await expect(holidayRow).toHaveAccessibleName(
    absenceName("Sick", tuesday, tuesday),
  );
  await expect(holidayRow).toContainText("Pending");

  await holidayRow.getByTestId("absence-edit").click();
  const dialog = page.getByTestId("absence-edit-dialog");
  await expect(dialog).toHaveAccessibleName("Edit absence");
  await dialog.getByTestId("absence-form-type-input").selectOption("vacation");
  await dialog.getByTestId("date-range-end").fill(wednesday);
  const saveEdit = dialog.getByTestId("absence-form-save");
  await expect(saveEdit).toHaveText("Save absence");
  await saveEdit.click();
  await expect(page.getByTestId("toast")).toHaveText("Absence updated.");
  await expect(holidayRow).toHaveAccessibleName(
    absenceName("Holiday", tuesday, wednesday),
  );
  await expect(holidayRow).toBeVisible();

  await openWeek(page, 3);
  for (const date of [tuesday, wednesday]) {
    await expect(occurrence(page, date, dailyTask)).toContainText(
      "Covering for Playwright Member · Holiday",
    );
    await expectAssignee(page, date, dailyTask, "Cover Colleague");
  }

  await openAbsences(page);
  await holidayRow.getByTestId("absence-remove").click();
  await expect(holidayRow).toHaveCount(0);
  await openWeek(page, 3);
  await expectAssignee(page, tuesday, dailyTask, "Playwright Member");
});

test("working hours hand a timed task outside them to cover", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await resetSchedule(page);
  const monday = weekStart(4);

  await openWeek(page, 4);
  await expectAssignee(page, monday, eveningTask, "Playwright Member");

  const dialog = await openOwnSchedule(page);
  const pattern = dialog.getByTestId("schedule-pattern-1");
  await pattern.getByTestId("schedule-pattern-hours-all-day").uncheck();
  await pattern.getByTestId("schedule-pattern-hours-start").fill("08:00");
  await pattern.getByTestId("schedule-pattern-hours-end").fill("17:00");
  await expect(pattern).toHaveAccessibleName(
    "Pattern 1 · Mon–Fri · 08:00–17:00",
  );
  await dialog.getByTestId("schedule-save").click();
  await expect(page.getByTestId("toast")).toHaveText(
    "Working schedule saved for Playwright Member.",
  );
  await expect(page.getByTestId("schedule-rule")).toHaveText([
    "Mon–Fri · 08:00–17:00",
  ]);

  await openWeek(page, 4);
  await expect(occurrence(page, monday, eveningTask)).toContainText(
    "Covering · Playwright Member is not scheduled to work",
  );
  await expectAssignee(page, monday, eveningTask, "Cover Colleague");
  await expectAssignee(page, monday, dailyTask, "Playwright Member");
});

test("a partial-day holiday covers only its hours and counts toward the yearly limit", {
  tag: "@admin",
}, async ({ page }) => {
  await signIn(page, "admin");
  await resetSchedule(page);
  const monday = weekStart(8);
  const sameYear = monday.slice(0, 4) === today.slice(0, 4);

  await openMember(page);
  const memberForm = page.getByTestId("member-details");
  await expect(memberForm).toHaveAccessibleName(
    "Details for Playwright Member",
  );
  await memberForm.getByTestId("member-details-weekly-hours-input").fill("40");
  await memberForm.getByTestId("member-details-vacation-days-input").fill("0");
  await memberForm.getByTestId("member-details-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Team member updated.");

  // 18:00–22:00 is half of an 8-hour day (40 h over five days); over a limit of 0.
  const prompts: string[] = [];
  page.on("dialog", (dialog) => {
    prompts.push(dialog.message());
    void dialog.accept();
  });
  const form = await newAbsence(page);
  await form.getByTestId("absence-form-type-input").selectOption("vacation");
  await form.getByTestId("date-range-start").fill(monday);
  await form.getByTestId("absence-form-hours-all-day").uncheck();
  await expect(form.getByTestId("date-range-end")).toHaveValue(monday);
  await form.getByTestId("absence-form-hours-start").fill("18:00");
  await form.getByTestId("absence-form-hours-end").fill("22:00");
  const save = form.getByTestId("absence-form-save");
  await expect(save).toHaveText("Add absence");
  await save.click();
  await expect(page.getByTestId("toast")).toHaveText("Absence recorded.");
  const row = await absenceCard(page, monday);
  await expect(row).toHaveAccessibleName(
    `${absenceName("Holiday", monday, monday)} · 18:00–22:00`,
  );
  await expect(row).toBeVisible();
  await expect(row).toContainText("0.5 working days");
  if (sameYear) {
    expect(prompts).toEqual([
      `This brings Playwright Member to 0.5 of 0 holiday days in ${today.slice(0, 4)}. Save anyway?`,
    ]);
    await openMember(page);
    await expect(page.getByTestId("holiday-left")).toHaveText(
      "0.5 days over the entitlement",
    );
  }

  await openWeek(page, 8);
  await expect(occurrence(page, monday, eveningTask)).toContainText(
    "Covering for Playwright Member · Holiday",
  );
  await expectAssignee(page, monday, eveningTask, "Cover Colleague");
  await expectAssignee(page, monday, dailyTask, "Playwright Member");

  await openAbsences(page);
  await row.getByTestId("absence-remove").click();
  await expect(row).toHaveCount(0);
  await openMember(page);
  await memberForm.getByTestId("member-details-weekly-hours-input").fill("");
  await memberForm.getByTestId("member-details-vacation-days-input").fill("");
  await memberForm.getByTestId("member-details-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Team member updated.");
});

test("hours over a date range apply on every day, picked in the calendar", {
  tag: "@admin",
}, async ({ page }) => {
  await signIn(page, "admin");
  await resetSchedule(page);
  const firstMonday = weekStart(9);
  const secondMonday = weekStart(10);
  const longDate = (date: string) =>
    format(date, {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });

  page.on("dialog", (dialog) => void dialog.accept());
  const form = await newAbsence(page);
  await form.getByTestId("absence-form-type-input").selectOption("training");
  for (const date of [firstMonday, secondMonday]) {
    const day = form.getByTestId(`date-range-day-${date}`);
    while ((await day.count()) === 0)
      await form.getByTestId("date-range-month-next").click();
    await expect(day).toHaveAccessibleName(longDate(date));
    await day.click();
  }
  await expect(form.getByTestId("date-range-start")).toHaveValue(firstMonday);
  await expect(form.getByTestId("date-range-end")).toHaveValue(secondMonday);
  await expect(
    form.getByTestId(`date-range-day-${addDays(firstMonday, 3)}`),
  ).toHaveAttribute("aria-pressed", "true");
  await form.getByTestId("absence-form-hours-all-day").uncheck();
  await expect(form).toContainText(
    "These hours apply to each day in the range.",
  );
  await form.getByTestId("absence-form-hours-start").fill("18:00");
  await form.getByTestId("absence-form-hours-end").fill("22:00");
  const save = form.getByTestId("absence-form-save");
  await expect(save).toHaveText("Add absence");
  await save.click();
  await expect(page.getByTestId("toast")).toHaveText("Absence recorded.");
  const row = await absenceCard(page, firstMonday);
  await expect(row).toHaveAccessibleName(
    `${absenceName("Training", firstMonday, secondMonday)} · 18:00–22:00`,
  );
  await expect(row).toBeVisible();

  // The 19:00 task falls inside the hours on both Mondays; the untimed one doesn't.
  for (const [offset, monday] of [
    [9, firstMonday],
    [10, secondMonday],
  ] as const) {
    await openWeek(page, offset);
    await expectAssignee(page, monday, eveningTask, "Cover Colleague");
    await expectAssignee(page, monday, dailyTask, "Playwright Member");
  }

  await openAbsences(page);
  await row.getByTestId("absence-remove").click();
  await expect(row).toHaveCount(0);
});

test("alternating-week patterns decide which weeks someone works", {
  tag: "@admin",
}, async ({ page }) => {
  await signIn(page, "admin");
  await resetSchedule(page);
  const weekA = weekStart(5);
  const weekB = weekStart(6);

  const dialog = await openOwnSchedule(page);
  const first = dialog.getByTestId("schedule-pattern-1");
  await first.getByTestId("schedule-pattern-interval").fill("2");
  await first.getByTestId("schedule-pattern-start").fill(weekA);

  await dialog.getByTestId("schedule-add-pattern").click();
  const second = dialog.getByTestId("schedule-pattern-2");
  for (const day of ["Mon", "Tue", "Wed", "Thu"]) {
    // The weekday checkboxes are visually hidden behind their chips.
    const chip = second.getByTestId(`schedule-weekday-${day}`);
    await chip.click();
    await expect(chip).not.toBeChecked();
  }
  await second.getByTestId("schedule-pattern-interval").fill("2");
  await second.getByTestId("schedule-pattern-start").fill(weekB);
  await expect(second).toHaveAccessibleName("Pattern 2 · Fri · every 2 weeks");
  await dialog.getByTestId("schedule-save").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("schedule-rule")).toHaveText([
    "Mon–Fri · every 2 weeks",
    "Fri · every 2 weeks",
  ]);

  await openWeek(page, 5);
  await expectAssignee(page, weekA, dailyTask, "Playwright Member");
  await expectAssignee(page, addDays(weekA, 4), dailyTask, "Playwright Member");
  await page.getByTestId("period-next").click();
  await expect(occurrence(page, weekB, dailyTask)).toContainText(
    "Covering · Playwright Member is not scheduled to work",
  );
  await expectAssignee(page, weekB, dailyTask, "Cover Colleague");
  await expectAssignee(page, addDays(weekB, 4), dailyTask, "Playwright Member");
});

test("calendar changes add a day off and an extra working day", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await resetSchedule(page);
  const thursday = addDays(weekStart(7), 3);
  const saturday = addDays(weekStart(7), 5);
  const longDate = (date: string) =>
    format(date, {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });

  const dialog = await openOwnSchedule(page);
  for (const [date, mode, status] of [
    [thursday, "off", "Off"],
    [saturday, "working", "All day"],
  ] as const) {
    const day = dialog.getByTestId(`schedule-day-${date}`);
    while ((await day.count()) === 0)
      await dialog.getByTestId("schedule-month-next").click();
    await expect(day).toHaveAccessibleName(longDate(date));
    await day.click();
    await expect(day).toHaveAttribute("aria-pressed", "true");
    await dialog.getByTestId(`schedule-day-${mode}`).check();
    await expect(day).toContainText(status);
  }
  await dialog.getByTestId("schedule-save").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("schedule-changes")).toContainText(
    "2 upcoming calendar changes.",
  );

  await openWeek(page, 7);
  await expect(occurrence(page, thursday, dailyTask)).toContainText(
    "Covering · Playwright Member is not scheduled to work",
  );
  await expectAssignee(page, thursday, dailyTask, "Cover Colleague");
  await expectAssignee(
    page,
    addDays(thursday, 1),
    dailyTask,
    "Playwright Member",
  );
  await expectAssignee(page, saturday, dailyTask, "Playwright Member");
  await expectAssignee(
    page,
    addDays(saturday, 1),
    dailyTask,
    "Cover Colleague",
  );
});

test("team members cannot change a colleague's schedule or absences", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await openMember(page, "cover-member");
  await expect(page.getByTestId("schedule-edit")).toHaveCount(0);
  const details = page.getByTestId("member-details");
  await expect(details).toHaveAccessibleName("Details for Cover Colleague");
  await expect(details).not.toContainText("Save details");
});
