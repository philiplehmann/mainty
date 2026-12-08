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
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
}

const memberPage = `/o/playwright-org/members/${memberId}`;

/** The member's profile and settings page. */
async function openMember(page: Page, id = memberId) {
  await page.goto(`/o/playwright-org/members/${id}`);
  await expect(
    page.getByRole("link", { name: "Profile & settings" }),
  ).toBeVisible();
}

/** Opens the member's absences and the dialog to add one; returns its form. */
async function newAbsence(page: Page) {
  await page.goto(`${memberPage}/absences`);
  await page
    .getByRole("button", { name: /^(Record absence|Request time off)$/ })
    .click();
  return page.getByRole("dialog").locator("form.absence-form");
}

async function openAbsences(page: Page) {
  await page.goto(`${memberPage}/absences`);
}

async function openWeek(page: Page, offset: number) {
  await page.getByRole("link", { name: "Plan ahead" }).click();
  await page
    .getByRole("combobox", { name: "Show plan for" })
    .selectOption("all");
  await page
    .getByRole("combobox", { name: "Choose a week" })
    .selectOption(weekStart(offset));
}

function occurrence(page: Page, date: string, task: string) {
  return page
    .getByRole("region", {
      name: format(date, { weekday: "long", month: "long", day: "numeric" }),
    })
    .getByRole("article")
    .filter({ hasText: task });
}

async function expectAssignee(
  page: Page,
  date: string,
  task: string,
  name: string,
) {
  await expect(
    occurrence(page, date, task)
      .getByRole("combobox", { name: `Assignment for ${task}` })
      .locator("option:checked"),
  ).toHaveText(`Automatic · ${name}`);
}

async function openOwnSchedule(page: Page) {
  await openMember(page);
  await page.getByRole("button", { name: "Edit working schedule" }).click();
  return page.getByRole("dialog", {
    name: "Working schedule · Playwright Member",
  });
}

test("an administrator records military service and the plan shows typed cover", async ({
  page,
}) => {
  await signIn(page, "admin@example.com", "admin123");
  await resetSchedule(page);
  const wednesday = addDays(weekStart(2), 2);

  const form = await newAbsence(page);
  await expect(form.locator('input[name="memberId"]')).toHaveValue(memberId);
  await form.getByLabel("Reason").selectOption("military");
  await form.getByLabel("From", { exact: true }).fill(wednesday);
  await form.getByLabel("Through").fill(wednesday);
  await form.getByLabel("Note (optional)").fill("Refresher course");
  await form.getByRole("button", { name: "Add absence" }).click();
  await expect(page.getByRole("status")).toHaveText("Absence recorded.");
  const row = page.getByRole("article", {
    name: absenceName("Military / civil service", wednesday, wednesday),
  });
  await expect(row).toContainText("Refresher course");
  // Absences recorded by an administrator need no approval.
  await expect(row).toContainText("Approved by Playwright Admin");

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

test("a team member records a sick day, changes it to a holiday and removes it", async ({
  page,
}) => {
  await signIn(page, "member@example.com", "member123");
  await resetSchedule(page);
  const tuesday = addDays(weekStart(3), 1);
  const wednesday = addDays(tuesday, 1);

  page.on("dialog", (dialog) => void dialog.accept());
  const form = await newAbsence(page);
  await form.getByLabel("Reason").selectOption("sick");
  await form.getByLabel("From", { exact: true }).fill(tuesday);
  await form.getByLabel("Through").fill(tuesday);
  await form.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Absence requested; an administrator will review it.",
  );
  const sickRow = page.getByRole("article", {
    name: absenceName("Sick", tuesday, tuesday),
  });
  await expect(sickRow).toContainText("Pending");

  await sickRow.getByRole("button", { name: "Edit absence" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit absence" });
  await dialog.getByLabel("Reason").selectOption("vacation");
  await dialog.getByLabel("Through").fill(wednesday);
  await dialog.getByRole("button", { name: "Save absence" }).click();
  await expect(page.getByRole("status")).toHaveText("Absence updated.");
  await expect(sickRow).toHaveCount(0);
  const holidayRow = page.getByRole("article", {
    name: absenceName("Holiday", tuesday, wednesday),
  });
  await expect(holidayRow).toBeVisible();

  await openWeek(page, 3);
  for (const date of [tuesday, wednesday]) {
    await expect(occurrence(page, date, dailyTask)).toContainText(
      "Covering for Playwright Member · Holiday",
    );
    await expectAssignee(page, date, dailyTask, "Cover Colleague");
  }

  await openAbsences(page);
  await holidayRow.getByRole("button", { name: "Remove absence" }).click();
  await expect(holidayRow).toHaveCount(0);
  await openWeek(page, 3);
  await expectAssignee(page, tuesday, dailyTask, "Playwright Member");
});

test("working hours hand a timed task outside them to cover", async ({
  page,
}) => {
  await signIn(page, "member@example.com", "member123");
  await resetSchedule(page);
  const monday = weekStart(4);

  await openWeek(page, 4);
  await expectAssignee(page, monday, eveningTask, "Playwright Member");

  const dialog = await openOwnSchedule(page);
  const pattern = dialog.getByRole("group", { name: /^Pattern 1/ });
  await pattern.getByRole("checkbox", { name: "All day" }).uncheck();
  await pattern.getByLabel("From", { exact: true }).fill("08:00");
  await pattern.getByLabel("To", { exact: true }).fill("17:00");
  await expect(pattern).toHaveAccessibleName(
    "Pattern 1 · Mon–Fri · 08:00–17:00",
  );
  await dialog.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Working schedule saved for Playwright Member.",
  );
  await expect(
    page.getByText("Mon–Fri · 08:00–17:00", { exact: true }),
  ).toBeVisible();

  await openWeek(page, 4);
  await expect(occurrence(page, monday, eveningTask)).toContainText(
    "Covering · Playwright Member is not scheduled to work",
  );
  await expectAssignee(page, monday, eveningTask, "Cover Colleague");
  await expectAssignee(page, monday, dailyTask, "Playwright Member");
});

test("a partial-day holiday covers only its hours and counts toward the yearly limit", async ({
  page,
}) => {
  await signIn(page, "admin@example.com", "admin123");
  await resetSchedule(page);
  const monday = weekStart(8);
  const sameYear = monday.slice(0, 4) === today.slice(0, 4);

  await openMember(page);
  const memberForm = page.getByRole("form", {
    name: "Details for Playwright Member",
  });
  await memberForm.getByLabel("Contract hours per week").fill("40");
  await memberForm.getByLabel("Holiday days per year").fill("0");
  await memberForm.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("status")).toHaveText("Team member updated.");

  // 18:00–22:00 is half of an 8-hour day (40 h over five days); over a limit of 0.
  const prompts: string[] = [];
  page.on("dialog", (dialog) => {
    prompts.push(dialog.message());
    void dialog.accept();
  });
  const form = await newAbsence(page);
  await form.getByLabel("Reason").selectOption("vacation");
  await form.getByLabel("From", { exact: true }).fill(monday);
  await form.getByRole("checkbox", { name: "All day" }).uncheck();
  await expect(form.getByLabel("Through")).toHaveValue(monday);
  await form.getByLabel("Away from").fill("18:00");
  await form.getByLabel("Back at").fill("22:00");
  await form.getByRole("button", { name: "Add absence" }).click();
  await expect(page.getByRole("status")).toHaveText("Absence recorded.");
  const row = page.getByRole("article", {
    name: `${absenceName("Holiday", monday, monday)} · 18:00–22:00`,
  });
  await expect(row).toBeVisible();
  await expect(row).toContainText("0.5 working days");
  if (sameYear) {
    expect(prompts).toEqual([
      `This brings Playwright Member to 0.5 of 0 holiday days in ${today.slice(0, 4)}. Save anyway?`,
    ]);
    await openMember(page);
    await expect(page.getByText("0.5 days over the entitlement")).toBeVisible();
  }

  await openWeek(page, 8);
  await expect(occurrence(page, monday, eveningTask)).toContainText(
    "Covering for Playwright Member · Holiday",
  );
  await expectAssignee(page, monday, eveningTask, "Cover Colleague");
  await expectAssignee(page, monday, dailyTask, "Playwright Member");

  await openAbsences(page);
  await row.getByRole("button", { name: "Remove absence" }).click();
  await expect(row).toHaveCount(0);
  await openMember(page);
  await memberForm.getByLabel("Contract hours per week").fill("");
  await memberForm.getByLabel("Holiday days per year").fill("");
  await memberForm.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("status")).toHaveText("Team member updated.");
});

test("hours over a date range apply on every day, picked in the calendar", async ({
  page,
}) => {
  await signIn(page, "admin@example.com", "admin123");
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
  await form.getByLabel("Reason").selectOption("training");
  for (const date of [firstMonday, secondMonday]) {
    const day = form.getByRole("button", { name: longDate(date) });
    while ((await day.count()) === 0)
      await form.getByRole("button", { name: "Next month" }).click();
    await day.click();
  }
  await expect(form.getByLabel("From", { exact: true })).toHaveValue(
    firstMonday,
  );
  await expect(form.getByLabel("Through")).toHaveValue(secondMonday);
  await expect(
    form.getByRole("button", { name: longDate(addDays(firstMonday, 3)) }),
  ).toHaveAttribute("aria-pressed", "true");
  await form.getByRole("checkbox", { name: "All day" }).uncheck();
  await expect(form).toContainText(
    "These hours apply to each day in the range.",
  );
  await form.getByLabel("Away from").fill("18:00");
  await form.getByLabel("Back at").fill("22:00");
  await form.getByRole("button", { name: "Add absence" }).click();
  await expect(page.getByRole("status")).toHaveText("Absence recorded.");
  const row = page.getByRole("article", {
    name: `${absenceName("Training", firstMonday, secondMonday)} · 18:00–22:00`,
  });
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
  await row.getByRole("button", { name: "Remove absence" }).click();
  await expect(row).toHaveCount(0);
});

test("alternating-week patterns decide which weeks someone works", async ({
  page,
}) => {
  await signIn(page, "admin@example.com", "admin123");
  await resetSchedule(page);
  const weekA = weekStart(5);
  const weekB = weekStart(6);

  const dialog = await openOwnSchedule(page);
  const first = dialog.getByRole("group", { name: /^Pattern 1/ });
  await first.getByLabel("Repeat every (weeks)").fill("2");
  await first.getByLabel("Valid from").fill(weekA);

  await dialog.getByRole("button", { name: "Add pattern" }).click();
  const second = dialog.getByRole("group", { name: /^Pattern 2/ });
  for (const day of ["Mon", "Tue", "Wed", "Thu"]) {
    // The weekday checkboxes are visually hidden behind their chip labels.
    await second.getByText(day, { exact: true }).click();
    await expect(second.getByRole("checkbox", { name: day })).not.toBeChecked();
  }
  await second.getByLabel("Repeat every (weeks)").fill("2");
  await second.getByLabel("Valid from").fill(weekB);
  await expect(second).toHaveAccessibleName("Pattern 2 · Fri · every 2 weeks");
  await dialog.getByRole("button", { name: "Save schedule" }).click();
  await expect(dialog).toHaveCount(0);
  for (const pattern of ["Mon–Fri · every 2 weeks", "Fri · every 2 weeks"])
    await expect(page.getByText(pattern, { exact: true })).toBeVisible();

  await openWeek(page, 5);
  await expectAssignee(page, weekA, dailyTask, "Playwright Member");
  await expectAssignee(page, addDays(weekA, 4), dailyTask, "Playwright Member");
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(occurrence(page, weekB, dailyTask)).toContainText(
    "Covering · Playwright Member is not scheduled to work",
  );
  await expectAssignee(page, weekB, dailyTask, "Cover Colleague");
  await expectAssignee(page, addDays(weekB, 4), dailyTask, "Playwright Member");
});

test("calendar changes add a day off and an extra working day", async ({
  page,
}) => {
  await signIn(page, "member@example.com", "member123");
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
    [thursday, "Day off", "Off"],
    [saturday, "Working", "All day"],
  ] as const) {
    const day = dialog.getByRole("button", { name: longDate(date) });
    while ((await day.count()) === 0)
      await dialog.getByRole("button", { name: "Next month" }).click();
    await day.click();
    await expect(day).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("radio", { name: mode, exact: true }).check();
    await expect(day).toContainText(status);
  }
  await dialog.getByRole("button", { name: "Save schedule" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("2 upcoming calendar changes.")).toBeVisible();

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

test("team members cannot change a colleague's schedule or absences", async ({
  page,
}) => {
  await signIn(page, "member@example.com", "member123");
  await openMember(page, "cover-member");
  await expect(
    page.getByRole("button", { name: "Edit working schedule" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("form", { name: "Details for Cover Colleague" }),
  ).not.toContainText("Save details");

  const statuses = await page.evaluate(async () => {
    const send = (path: string, method: string, body?: unknown) =>
      fetch(path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }).then((response) => response.status);
    const own = {
      id: `permission-${crypto.randomUUID()}`,
      memberId: "playwright-member",
      type: "training",
      startDate: "2027-03-01",
      endDate: "2027-03-01",
      startTime: null,
      endTime: null,
      note: "",
    };
    return {
      colleagueSchedule: await send(
        "/api/orgs/playwright-org/team/cover-member/schedule",
        "PUT",
        {
          rules: [],
          exceptions: [],
        },
      ),
      colleagueAbsence: await send(
        "/api/orgs/playwright-org/absences",
        "POST",
        {
          ...own,
          id: `colleague-${crypto.randomUUID()}`,
          memberId: "cover-member",
        },
      ),
      ownAbsence: await send("/api/orgs/playwright-org/absences", "POST", own),
      moveToColleague: await send(
        `/api/orgs/playwright-org/absences/${own.id}`,
        "PUT",
        {
          ...own,
          memberId: "cover-member",
        },
      ),
      removeOwn: await send(
        `/api/orgs/playwright-org/absences/${own.id}`,
        "DELETE",
      ),
    };
  });
  expect(statuses).toEqual({
    colleagueSchedule: 403,
    colleagueAbsence: 403,
    ownAbsence: 200,
    moveToColleague: 403,
    removeOwn: 200,
  });
});

test("the API rejects malformed schedules, absences and plan data", async ({
  page,
}) => {
  await signIn(page, "admin@example.com", "admin123");
  const statuses = await page.evaluate(async (id) => {
    const send = (path: string, method: string, body: unknown) =>
      fetch(path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).then((response) => response.status);
    const rule = {
      id: "weekly",
      weekdays: [0, 1, 2, 3, 4],
      startTime: null,
      endTime: null,
      intervalWeeks: 1,
      startDate: "2026-01-05",
      endDate: null,
    };
    const schedule = (patch: object) =>
      send(`/api/orgs/playwright-org/team/${id}/schedule`, "PUT", {
        rules: [{ ...rule, ...patch }],
        exceptions: [],
      });
    const absence = (patch: object) =>
      send("/api/orgs/playwright-org/absences", "POST", {
        id: `bad-${crypto.randomUUID()}`,
        memberId: id,
        type: "vacation",
        startDate: "2027-04-01",
        endDate: "2027-04-01",
        startTime: null,
        endTime: null,
        note: "",
        ...patch,
      });
    const { state } = await fetch("/api/orgs/playwright-org/state").then(
      (response) => response.json(),
    );
    const withMember = (patch: object) =>
      send("/api/orgs/playwright-org/state", "PUT", {
        ...state,
        team: state.team.map((member: { id: string }) =>
          member.id === id ? { ...member, ...patch } : member,
        ),
      });
    return {
      weekdayOutOfRange: await schedule({ weekdays: [7] }),
      duplicateWeekday: await schedule({ weekdays: [1, 1] }),
      startTimeOnly: await schedule({ startTime: "08:00" }),
      invertedHours: await schedule({ startTime: "17:00", endTime: "08:00" }),
      badTime: await schedule({ startTime: "8am", endTime: "17:00" }),
      zeroInterval: await schedule({ intervalWeeks: 0 }),
      fractionalInterval: await schedule({ intervalWeeks: 1.5 }),
      impossibleDate: await schedule({ startDate: "2026-02-30" }),
      unknownReason: await absence({ type: "holiday" }),
      reversedDates: await absence({ endDate: "2027-03-01" }),
      longNote: await absence({ note: "x".repeat(181) }),
      partialInverted: await absence({ startTime: "12:00", endTime: "08:00" }),
      partialStartOnly: await absence({ startTime: "08:00" }),
      paddedName: await withMember({ name: " Playwright Member " }),
      tooManyHours: await withMember({ weeklyHours: 101 }),
      tooPreciseDays: await withMember({ vacationDays: 12.345 }),
      valid: await schedule({}),
    };
  }, memberId);
  // 422: rejected by the request schema; 400: rejected by the app's own validation.
  expect(statuses).toEqual({
    weekdayOutOfRange: 422,
    duplicateWeekday: 422,
    startTimeOnly: 400,
    invertedHours: 400,
    badTime: 422,
    zeroInterval: 422,
    fractionalInterval: 422,
    impossibleDate: 400,
    unknownReason: 422,
    reversedDates: 400,
    longNote: 422,
    partialInverted: 400,
    partialStartOnly: 400,
    paddedName: 400,
    tooManyHours: 422,
    tooPreciseDays: 400,
    valid: 200,
  });
});
