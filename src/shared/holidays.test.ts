import { describe, expect, test } from "bun:test";
import {
  vacationDaysUsed,
  weeklySchedule,
  workingWindowsOn,
} from "./availability";
import {
  holidaysInYear,
  holidayYearError,
  publicHolidaysOf,
  scheduleWithHolidays,
  withPublicHolidays,
} from "./holidays";
import { targetMinutes } from "./timesheet";
import type { HolidayCalendar, MaintenanceState } from "./types";

const aarau: HolidayCalendar = {
  id: "aarau",
  name: "Aarau",
  source: { provider: "date-holidays", country: "CH", region: "AG" },
  holidays: [
    { date: "2026-12-25", name: "Christmas Day", custom: false },
    // A Saturday: nothing changes on a day off.
    { date: "2026-12-26", name: "St Stephen's Day", custom: false },
    { date: "2027-01-01", name: "New Year's Day", custom: false },
    { date: "2027-01-02", name: "Berchtoldstag", custom: true },
  ],
};

function member(id: string, holidayCalendarId: string | null) {
  return {
    id,
    name: id,
    email: null,
    accountLinked: false,
    active: true,
    schedule: weeklySchedule(),
    weeklyHours: 40,
    vacationDays: 25,
    holidayCalendarId,
  };
}

const state: Pick<MaintenanceState, "team" | "holidayCalendars" | "absences"> =
  {
    team: [member("ada", "aarau"), member("bea", null)],
    holidayCalendars: [aarau],
    absences: [],
  };

describe("withPublicHolidays", () => {
  test("makes the region's holidays days off for its members only", () => {
    const planned = withPublicHolidays(state);
    const [ada, bea] = planned.team;
    expect(ada && workingWindowsOn(ada.schedule, "2026-12-25")).toEqual([]);
    expect(ada && workingWindowsOn(ada.schedule, "2026-12-24")).toHaveLength(1);
    expect(bea && workingWindowsOn(bea.schedule, "2026-12-25")).toHaveLength(1);
    // The plan itself keeps its schedules.
    expect(state.team[0]?.schedule.exceptions).toEqual([]);
  });

  test("leaves the plan as it is without calendars", () => {
    const plain = { ...state, holidayCalendars: [] };
    expect(withPublicHolidays(plain)).toBe(plain);
  });

  test("lets a calendar change make a public holiday a working day", () => {
    const schedule = {
      rules: weeklySchedule().rules,
      exceptions: [
        {
          date: "2026-12-25",
          working: true,
          startTime: "08:00",
          endTime: "12:00",
        },
      ],
    };
    expect(
      workingWindowsOn(
        scheduleWithHolidays(schedule, ["2026-12-25"]),
        "2026-12-25",
      ),
    ).toEqual([{ start: "08:00", end: "12:00" }]);
  });

  test("keeps public holidays out of holiday balances and contract targets", () => {
    const absences = [
      {
        id: "christmas",
        memberId: "ada",
        type: "vacation" as const,
        // Mon 2026-12-21 to Fri 2027-01-01: 10 working days, 2 of them public holidays.
        startDate: "2026-12-21",
        endDate: "2027-01-01",
        startTime: null,
        endTime: null,
        note: "",
        status: "approved" as const,
        reviewedBy: null,
        reviewedAt: null,
      },
    ];
    expect(vacationDaysUsed({ ...state, absences }, "ada", 2026)).toBe(9);
    const planned = withPublicHolidays({ ...state, absences });
    expect(vacationDaysUsed(planned, "ada", 2026)).toBe(8);
    expect(vacationDaysUsed(planned, "ada", 2027)).toBe(0);
    const ada = planned.team[0];
    if (!ada) throw new Error("missing member");
    expect(targetMinutes(ada, [], "2026-12-25")).toBe(0);
    // Public holidays are paid: the other days keep their 8 hours.
    expect(targetMinutes(ada, [], "2026-12-24")).toBe(480);
  });
});

describe("publicHolidaysOf", () => {
  test("maps a member's holidays by date", () => {
    expect(publicHolidaysOf(state, "ada").get("2027-01-02")?.name).toBe(
      "Berchtoldstag",
    );
    expect(publicHolidaysOf(state, "bea").size).toBe(0);
  });
});

describe("holidaysInYear", () => {
  test("picks one calendar year", () => {
    expect(holidaysInYear(aarau, 2027).map((holiday) => holiday.date)).toEqual([
      "2027-01-01",
      "2027-01-02",
    ]);
  });
});

describe("holidayYearError", () => {
  const day = (date: string, name = "Holiday") => ({
    date,
    name,
    custom: false,
  });

  test("accepts distinct named days in the year", () => {
    expect(
      holidayYearError(2027, [day("2027-01-01"), day("2027-12-25")]),
    ).toBeNull();
    expect(holidayYearError(2027, [])).toBeNull();
  });

  test("refuses days outside the year, duplicates and blank names", () => {
    expect(holidayYearError(2027, [day("2026-12-25")])).toContain("not a date");
    expect(holidayYearError(2027, [day("2027-02-30")])).toContain("not a date");
    expect(
      holidayYearError(2027, [day("2027-01-01"), day("2027-01-01")]),
    ).toContain("twice");
    expect(holidayYearError(2027, [day("2027-01-01", "  ")])).toContain(
      "needs a name",
    );
    expect(holidayYearError(1800, [])).toContain("between");
    expect(holidayYearError(Number.NaN, [])).toContain("between");
  });
});
