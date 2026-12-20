import { describe, expect, test } from "bun:test";
import {
  absenceDaysOn,
  absenceOn,
  absentAt,
  describeSchedule,
  isWorkingAt,
  ruleAppliesOn,
  scheduledWeeklyHours,
  vacationDaysUsed,
  validateWorkSchedule,
  weeklySchedule,
  workingWindowsOn,
} from "./availability";
import type { Absence, WorkRule, WorkSchedule } from "./types";

function rule(overrides: Partial<WorkRule> = {}): WorkRule {
  return {
    id: "rule",
    weekdays: [0, 1, 2, 3, 4],
    startTime: null,
    endTime: null,
    intervalWeeks: 1,
    startDate: "2026-10-05",
    endDate: null,
    ...overrides,
  };
}

describe("ruleAppliesOn", () => {
  test("counts the repeat cycle from the Monday of the start week", () => {
    const everyOtherWeek = rule({ intervalWeeks: 2, startDate: "2026-10-08" });
    expect(ruleAppliesOn(everyOtherWeek, "2026-10-07")).toBe(false);
    expect(ruleAppliesOn(everyOtherWeek, "2026-10-09")).toBe(true);
    expect(ruleAppliesOn(everyOtherWeek, "2026-10-12")).toBe(false);
    expect(ruleAppliesOn(everyOtherWeek, "2026-10-19")).toBe(true);
  });

  test("supports longer cycles such as every fourth week", () => {
    const monthly = rule({ weekdays: [0], intervalWeeks: 4 });
    const mondays = ["2026-10-05", "2026-10-12", "2026-10-26", "2026-11-02"];
    expect(mondays.map((date) => ruleAppliesOn(monthly, date))).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });
});

describe("workingWindowsOn", () => {
  test("returns sorted windows from every matching pattern", () => {
    const split: WorkSchedule = {
      rules: [
        rule({ id: "afternoon", startTime: "13:00", endTime: "17:00" }),
        rule({ id: "morning", startTime: "08:00", endTime: "12:00" }),
      ],
      exceptions: [],
    };
    expect(workingWindowsOn(split, "2026-10-05")).toEqual([
      { start: "08:00", end: "12:00" },
      { start: "13:00", end: "17:00" },
    ]);
    expect(isWorkingAt(split, "2026-10-05", "12:30")).toBe(false);
    expect(isWorkingAt(split, "2026-10-05", "13:00")).toBe(true);
  });

  test("overlapping and touching patterns merge into one window", () => {
    const overlapping: WorkSchedule = {
      rules: [
        rule({ id: "all-day" }),
        rule({ id: "office", startTime: "08:00", endTime: "17:00" }),
      ],
      exceptions: [],
    };
    expect(workingWindowsOn(overlapping, "2026-10-05")).toEqual([
      { start: "00:00", end: "24:00" },
    ]);
    const touching: WorkSchedule = {
      rules: [
        rule({ id: "early", startTime: "06:00", endTime: "12:00" }),
        rule({ id: "late", startTime: "12:00", endTime: "18:00" }),
      ],
      exceptions: [],
    };
    expect(workingWindowsOn(touching, "2026-10-05")).toEqual([
      { start: "06:00", end: "18:00" },
    ]);
  });

  test("an all-day window covers the last minute of the day", () => {
    expect(isWorkingAt(weeklySchedule(), "2026-10-05", "23:59")).toBe(true);
    expect(isWorkingAt(weeklySchedule(), "2026-10-10", "12:00")).toBe(false);
  });

  test("a calendar entry replaces every pattern on its date", () => {
    const schedule = weeklySchedule();
    schedule.exceptions.push({
      date: "2026-10-05",
      working: false,
      startTime: null,
      endTime: null,
    });
    expect(workingWindowsOn(schedule, "2026-10-05")).toEqual([]);
    expect(workingWindowsOn(schedule, "2026-10-06")).toHaveLength(1);
  });
});

describe("absenceOn", () => {
  test("matches only the member and the inclusive date range", () => {
    const absences = [
      {
        id: "a",
        memberId: "ada",
        type: "sick" as const,
        startDate: "2026-10-05",
        endDate: "2026-10-06",
        startTime: null,
        endTime: null,
        note: "",
        status: "approved" as const,
        reviewedBy: null,
        reviewedAt: null,
      },
    ];
    expect(absenceOn(absences, "ada", "2026-10-04")).toBeUndefined();
    expect(absenceOn(absences, "ada", "2026-10-06")?.type).toBe("sick");
    expect(absenceOn(absences, "linus", "2026-10-05")).toBeUndefined();
  });
});

describe("describeSchedule", () => {
  test("summarises patterns, hours, cycles and calendar changes", () => {
    expect(describeSchedule(weeklySchedule())).toBe("Mon–Fri");
    expect(
      describeSchedule({
        rules: [
          rule({ weekdays: [0, 2], startTime: "08:00", endTime: "12:00" }),
          rule({ id: "b", weekdays: [4], intervalWeeks: 2 }),
        ],
        exceptions: [
          {
            date: "2026-10-05",
            working: false,
            startTime: null,
            endTime: null,
          },
        ],
      }),
    ).toBe("Mon, Wed · 08:00–12:00 + Fri · every 2 weeks · 1 calendar change");
    expect(describeSchedule({ rules: [], exceptions: [] })).toBe(
      "Calendar only",
    );
  });
});

describe("validateWorkSchedule", () => {
  test("accepts the default schedule and end-of-day windows", () => {
    expect(validateWorkSchedule(weeklySchedule(), "Ada")).toBeNull();
    expect(
      validateWorkSchedule(
        {
          rules: [rule({ startTime: "18:00", endTime: "24:00" })],
          exceptions: [],
        },
        "Ada",
      ),
    ).toBeNull();
  });

  test.each([
    [
      "a pattern without weekdays",
      { rules: [rule({ weekdays: [] })], exceptions: [] },
      "Ada's working pattern 1 needs at least one valid weekday.",
    ],
    [
      "a pattern with only a start time",
      { rules: [rule({ startTime: "08:00" })], exceptions: [] },
      "Ada's working pattern 1 needs both a start and end time (HH:MM), or neither for all day.",
    ],
    [
      "a pattern ending before it starts",
      {
        rules: [rule({ startTime: "17:00", endTime: "08:00" })],
        exceptions: [],
      },
      "Ada's working pattern 1 must end after it starts.",
    ],
    [
      "an out-of-range repeat",
      { rules: [rule({ intervalWeeks: 0 })], exceptions: [] },
      "Ada's working pattern 1 must repeat every 1–52 weeks.",
    ],
    [
      "an end date before the start date",
      { rules: [rule({ endDate: "2026-10-01" })], exceptions: [] },
      "Ada's working pattern 1 must end on or after its start date.",
    ],
    [
      "duplicate pattern IDs",
      { rules: [rule(), rule()], exceptions: [] },
      "Ada's working pattern 2 needs a unique ID.",
    ],
    [
      "duplicate calendar dates",
      {
        rules: [],
        exceptions: [
          { date: "2026-10-05", working: true, startTime: null, endTime: null },
          {
            date: "2026-10-05",
            working: false,
            startTime: null,
            endTime: null,
          },
        ],
      },
      "Ada has an invalid or duplicate calendar date.",
    ],
    [
      "hours on a day off",
      {
        rules: [],
        exceptions: [
          {
            date: "2026-10-05",
            working: false,
            startTime: "08:00",
            endTime: "12:00",
          },
        ],
      },
      "Ada's calendar entry on 2026-10-05 cannot have hours on a day off.",
    ],
  ] satisfies [string, WorkSchedule, string][])(
    "rejects %s",
    (_label, schedule, message) => {
      expect(validateWorkSchedule(schedule, "Ada")).toBe(message);
    },
  );
});

function absence(overrides: Partial<Absence> = {}): Absence {
  return {
    id: "away",
    memberId: "ada",
    type: "vacation",
    startDate: "2026-10-06",
    endDate: "2026-10-06",
    startTime: null,
    endTime: null,
    note: "",
    status: "approved",
    reviewedBy: null,
    reviewedAt: null,
    ...overrides,
  };
}

/** Mon–Fri 08:00–12:00 and 13:00–17:00: an 8-hour day. */
const morningHours = rule({ id: "am", startTime: "08:00", endTime: "12:00" });
const officeHours: WorkSchedule = {
  rules: [
    morningHours,
    rule({ id: "pm", startTime: "13:00", endTime: "17:00" }),
  ],
  exceptions: [],
};

describe("absentAt", () => {
  const morning = absence({ startTime: "08:00", endTime: "12:00" });

  test("a whole-day absence blocks every time on its dates", () => {
    const week = absence({ endDate: "2026-10-08" });
    expect(absentAt(week, officeHours, "2026-10-08", "15:00")).toBe(true);
    expect(absentAt(week, officeHours, "2026-10-09", null)).toBe(false);
  });

  test("a partial absence blocks only times inside its hours", () => {
    expect(absentAt(morning, officeHours, "2026-10-06", "08:00")).toBe(true);
    expect(absentAt(morning, officeHours, "2026-10-06", "12:00")).toBe(false);
    expect(absentAt(morning, officeHours, "2026-10-07", "09:00")).toBe(false);
  });

  test("hours over several dates apply on each of them", () => {
    const mornings = absence({
      endDate: "2026-10-16",
      startTime: "08:00",
      endTime: "12:00",
    });
    expect(absentAt(mornings, officeHours, "2026-10-12", "09:00")).toBe(true);
    expect(absentAt(mornings, officeHours, "2026-10-12", "14:00")).toBe(false);
    expect(absentAt(mornings, officeHours, "2026-10-17", "09:00")).toBe(false);
  });

  test("without a time, a partial absence blocks only when no working time is left", () => {
    expect(absentAt(morning, officeHours, "2026-10-06", null)).toBe(false);
    const afternoonOnly: WorkSchedule = {
      rules: [morningHours],
      exceptions: [],
    };
    expect(absentAt(morning, afternoonOnly, "2026-10-06", null)).toBe(true);
  });
});

describe("absenceDaysOn", () => {
  const member = { schedule: officeHours, weeklyHours: 40 };

  test("counts a working day as one and a day off as zero", () => {
    const weekend = absence({ startDate: "2026-10-09", endDate: "2026-10-11" });
    expect(absenceDaysOn(weekend, member, "2026-10-09")).toBe(1);
    expect(absenceDaysOn(weekend, member, "2026-10-10")).toBe(0);
  });

  test("counts a partial day as its share of the working hours", () => {
    const morning = absence({ startTime: "08:00", endTime: "12:00" });
    expect(absenceDaysOn(morning, member, "2026-10-06")).toBe(0.5);
    // Hours outside the working time don't count.
    const lunch = absence({ startTime: "11:00", endTime: "14:00" });
    expect(absenceDaysOn(lunch, member, "2026-10-06")).toBe(0.25);
  });

  test("counts each working day of a multi-day partial absence", () => {
    // Tue 2026-10-06 through Mon 2026-10-12, mornings only.
    const mornings = absence({
      endDate: "2026-10-12",
      startTime: "08:00",
      endTime: "12:00",
    });
    let total = 0;
    for (let day = 6; day <= 12; day += 1)
      total += absenceDaysOn(
        mornings,
        member,
        `2026-10-${String(day).padStart(2, "0")}`,
      );
    // Five working days at half a day each; the weekend counts as zero.
    expect(total).toBe(2.5);
  });

  test("uses the contract hours when the schedule has no hours", () => {
    const twoHours = absence({ startTime: "08:00", endTime: "10:00" });
    const allDay = { schedule: weeklySchedule(), weeklyHours: 20 };
    // 20 h over five working days is a 4-hour day.
    expect(absenceDaysOn(twoHours, allDay, "2026-10-06")).toBe(0.5);
    expect(
      absenceDaysOn(twoHours, { ...allDay, weeklyHours: null }, "2026-10-06"),
    ).toBe(0.25);
  });
});

describe("vacationDaysUsed", () => {
  test("counts the part-timer's working days in the year, holidays only", () => {
    const team = [
      {
        id: "ada",
        name: "Ada",
        email: null,
        accountLinked: false,
        active: true,
        // Mondays and Tuesdays only.
        schedule: weeklySchedule([0, 1]),
        weeklyHours: 16,
        vacationDays: 10,
        holidayCalendarId: null,
      },
    ];
    const absences = [
      // Mon 2026-12-28 through Sun 2027-01-03: 2 working days in 2026.
      absence({ id: "a", startDate: "2026-12-28", endDate: "2027-01-03" }),
      // 4 of 8 hours on a Monday.
      absence({
        id: "b",
        startDate: "2026-10-05",
        endDate: "2026-10-05",
        startTime: "08:00",
        endTime: "12:00",
      }),
      absence({ id: "c", type: "sick", startDate: "2026-10-06" }),
      // Rejected requests don't use up holiday.
      absence({
        id: "d",
        startDate: "2026-11-02",
        endDate: "2026-11-03",
        status: "rejected",
      }),
    ];
    expect(vacationDaysUsed({ team, absences }, "ada", 2026)).toBe(2.5);
    expect(vacationDaysUsed({ team, absences }, "ada", 2027)).toBe(0);
  });
});

describe("scheduledWeeklyHours", () => {
  test("adds up the hours of the patterns in effect", () => {
    expect(scheduledWeeklyHours(officeHours, "2026-10-06")).toBe(40);
    const alternate: WorkSchedule = {
      rules: [rule({ startTime: "08:00", endTime: "12:00", intervalWeeks: 2 })],
      exceptions: [],
    };
    expect(scheduledWeeklyHours(alternate, "2026-10-06")).toBe(10);
  });

  test("is unknown for all-day patterns or before any pattern starts", () => {
    expect(scheduledWeeklyHours(weeklySchedule(), "2026-10-06")).toBeNull();
    expect(scheduledWeeklyHours(officeHours, "2026-01-01")).toBeNull();
  });
});
