import { describe, expect, test } from "bun:test";
import { weeklySchedule } from "./availability";
import type { Absence, TimeEntry } from "./types";
import {
  isoDuration,
  isoWeek,
  memberWorkReport,
  requiredBreak,
  workRules,
} from "./work-hours";

const member = {
  id: "ada",
  name: "Ada",
  email: "ada@example.com",
  schedule: weeklySchedule(),
  weeklyHours: 40,
};

let counter = 0;
const entry = (
  date: string,
  startTime: string,
  endTime: string | null,
  overrides: Partial<TimeEntry> = {},
): TimeEntry => ({
  id: `time-${counter++}`,
  memberId: "ada",
  date,
  startTime,
  endTime,
  comment: "",
  projectId: null,
  taskId: null,
  ...overrides,
});

const absence = (overrides: Partial<Absence>): Absence => ({
  id: "absence",
  memberId: "ada",
  type: "vacation",
  startDate: "2026-03-04",
  endDate: "2026-03-04",
  startTime: null,
  endTime: null,
  note: "",
  status: "approved",
  reviewedBy: null,
  reviewedAt: null,
  ...overrides,
});

describe("isoWeek", () => {
  test("follows ISO 8601 week numbering", () => {
    expect(isoWeek("2026-01-01")).toBe("2026-W01");
    expect(isoWeek("2027-01-01")).toBe("2026-W53");
    expect(isoWeek("2024-12-30")).toBe("2025-W01");
    expect(isoWeek("2026-12-20")).toBe("2026-W51");
  });
});

describe("isoDuration", () => {
  test("writes hours and minutes", () => {
    expect(isoDuration(0)).toBe("PT0M");
    expect(isoDuration(45)).toBe("PT45M");
    expect(isoDuration(480)).toBe("PT8H");
    expect(isoDuration(450)).toBe("PT7H30M");
  });
});

describe("requiredBreak", () => {
  test("Swiss breaks apply above 5½, 7 and 9 hours", () => {
    const rules = workRules["ch-arg"];
    expect(requiredBreak(rules, 330)).toBe(0);
    expect(requiredBreak(rules, 331)).toBe(15);
    expect(requiredBreak(rules, 421)).toBe(30);
    expect(requiredBreak(rules, 541)).toBe(60);
  });

  test("German breaks apply above 6 and 9 hours", () => {
    const rules = workRules["de-arbzg"];
    expect(requiredBreak(rules, 360)).toBe(0);
    expect(requiredBreak(rules, 361)).toBe(30);
    expect(requiredBreak(rules, 541)).toBe(45);
  });
});

describe("memberWorkReport", () => {
  test("records start, end, breaks and time worked per day", () => {
    const report = memberWorkReport(
      member,
      [],
      [
        entry("2026-03-02", "08:00", "10:00"),
        // Touching entries are one stretch of work.
        entry("2026-03-02", "10:00", "12:00"),
        // A 10-minute interruption is not a break.
        entry("2026-03-02", "12:10", "12:30"),
        entry("2026-03-02", "13:00", "17:00"),
        entry("2026-03-03", "09:00", null),
      ],
      "2026-03-02",
      "2026-03-03",
      "ch-arg",
    );
    const [monday, tuesday] = report.days;
    expect(monday).toMatchObject({
      start: "08:00",
      end: "17:00",
      workedMinutes: 500,
      breaks: [{ start: "12:30", end: "13:00" }],
      breakMinutes: 30,
      targetMinutes: 480,
      balanceMinutes: 20,
      issues: [],
    });
    expect(monday?.intervals).toHaveLength(3);
    // Running entries are left out.
    expect(tuesday).toMatchObject({ start: null, workedMinutes: 0 });
    expect(report.entries).toHaveLength(4);
    expect(report.totals).toMatchObject({
      workedMinutes: 500,
      targetMinutes: 960,
      balanceMinutes: -460,
      workedDays: 1,
    });
  });

  test("flags short breaks, short rest and long weeks", () => {
    const entries = [
      entry("2026-03-02", "07:00", "15:00"),
      entry("2026-03-02", "18:00", "22:00"),
      // 8 h after Monday's end.
      entry("2026-03-03", "06:00", "15:00"),
      entry("2026-03-04", "06:00", "16:00"),
      entry("2026-03-05", "06:00", "16:00"),
      entry("2026-03-06", "06:00", "16:00"),
    ];
    const report = memberWorkReport(
      member,
      [],
      entries,
      "2026-03-02",
      "2026-03-08",
      "ch-arg",
    );
    const kinds = report.issues.map((issue) => `${issue.date} ${issue.kind}`);
    expect(kinds).toContain("2026-03-02 span");
    expect(kinds).toContain("2026-03-03 rest");
    expect(kinds).toContain("2026-03-03 break");
    expect(kinds).toContain("2026-03-02 weekly");
    expect(report.days[1]?.restMinutes).toBe(8 * 60);
    expect(
      report.issues.find((issue) => issue.kind === "break")?.reference,
    ).toBe("Art. 15 ArG");

    const german = memberWorkReport(
      member,
      [],
      entries,
      "2026-03-02",
      "2026-03-08",
      "de-arbzg",
    );
    expect(german.issues.map((issue) => issue.kind)).toContain("daily");
    expect(
      memberWorkReport(member, [], entries, "2026-03-02", "2026-03-08", "none")
        .issues,
    ).toEqual([]);
  });

  test("measures rest from the day before the period", () => {
    const report = memberWorkReport(
      member,
      [],
      [
        entry("2026-03-01", "14:00", "23:00"),
        entry("2026-03-02", "06:00", "08:00"),
      ],
      "2026-03-02",
      "2026-03-02",
      "ch-arg",
    );
    expect(report.days[0]?.restMinutes).toBe(7 * 60);
    expect(report.entries).toHaveLength(1);
  });

  test("checks a night shift across midnight as one shift", () => {
    const report = memberWorkReport(
      member,
      [],
      [
        entry("2026-03-02", "18:00", "24:00"),
        entry("2026-03-03", "00:00", "06:00"),
      ],
      "2026-03-02",
      "2026-03-03",
      "de-arbzg",
    );
    // 12 hours without a break: too long, and the break is missing.
    expect(report.days[0]?.issues).toEqual([]);
    expect(report.days[1]?.issues.map((issue) => issue.kind)).toEqual([
      "break",
      "daily",
    ]);
  });

  test("checks whole weeks against the weekly maximum", () => {
    // 10 h a day, Monday 28 September to Saturday 3 October: 60 h.
    const entries = [
      "2026-09-28",
      "2026-09-29",
      "2026-09-30",
      "2026-10-01",
      "2026-10-02",
      "2026-10-03",
    ].flatMap((date) => [
      entry(date, "07:00", "12:00"),
      entry(date, "13:00", "18:00"),
    ]);
    for (const [from, to] of [
      ["2026-09-01", "2026-09-30"],
      ["2026-10-01", "2026-10-31"],
    ] as const) {
      const report = memberWorkReport(member, [], entries, from, to, "ch-arg");
      expect(report.issues.filter((issue) => issue.kind === "weekly")).toEqual([
        expect.objectContaining({
          date: "2026-09-28",
          message: "60:00 h worked in week 2026-W40; at most 45:00 h.",
        }),
      ]);
    }
  });

  test("days after today have no target or balance yet", () => {
    const report = memberWorkReport(
      member,
      [],
      [entry("2026-03-02", "08:00", "17:00")],
      "2026-03-02",
      "2026-03-06",
      "ch-arg",
      undefined,
      "2026-03-03",
    );
    expect(report.days.map((day) => day.targetMinutes)).toEqual([
      480,
      480,
      null,
      null,
      null,
    ]);
    expect(report.totals).toMatchObject({
      workedMinutes: 540,
      targetMinutes: 960,
      balanceMinutes: -420,
    });
    expect(report.weeks[0]).toMatchObject({
      targetMinutes: 960,
      balanceMinutes: -420,
    });
  });

  test("work past midnight is one shift, not a short rest", () => {
    const report = memberWorkReport(
      member,
      [],
      [
        entry("2026-03-02", "20:00", "24:00"),
        entry("2026-03-03", "00:00", "02:00"),
      ],
      "2026-03-02",
      "2026-03-03",
      "ch-arg",
    );
    expect(report.days[1]?.restMinutes).toBeNull();
    expect(report.issues.filter((issue) => issue.kind === "rest")).toEqual([]);
  });

  test("absences lower the target and are listed", () => {
    const report = memberWorkReport(
      member,
      [
        absence({}),
        absence({
          id: "half",
          type: "sick",
          startDate: "2026-03-05",
          endDate: "2026-03-05",
          startTime: "08:00",
          endTime: "12:00",
          status: "pending",
        }),
        absence({
          id: "rejected",
          startDate: "2026-03-06",
          endDate: "2026-03-06",
          status: "rejected",
        }),
      ],
      [],
      "2026-03-04",
      "2026-03-06",
      "ch-arg",
    );
    const [wednesday, thursday, friday] = report.days;
    expect(wednesday).toMatchObject({
      targetMinutes: 0,
      absences: [{ label: "Holiday", hours: null, pending: false, days: 1 }],
    });
    expect(thursday?.absences[0]).toMatchObject({
      label: "Sick",
      hours: "08:00–12:00",
      pending: true,
    });
    expect(friday?.absences).toEqual([]);
    expect(report.totals.absenceDays).toBe(1.5);
  });

  test("groups ISO weeks and totals by project", () => {
    const report = memberWorkReport(
      { ...member, weeklyHours: null },
      [],
      [
        entry("2026-03-01", "09:00", "10:00", { projectId: "p1" }),
        entry("2026-03-02", "09:00", "11:00", {
          projectId: "p1",
          taskId: "t1",
        }),
        entry("2026-03-02", "13:00", "14:00"),
      ],
      "2026-03-01",
      "2026-03-02",
      "none",
      {
        projects: new Map([["p1", { name: "Pumps", client: "City" }]]),
        tasks: new Map([["t1", { name: "Seals", issue: null }]]),
      },
    );
    expect(report.weeks.map((week) => week.week)).toEqual([
      "2026-W09",
      "2026-W10",
    ]);
    expect(report.weeks[0]).toMatchObject({
      from: "2026-03-01",
      to: "2026-03-01",
      targetMinutes: null,
    });
    expect(report.projects).toEqual([
      { projectId: "p1", project: "Pumps", client: "City", minutes: 180 },
      { projectId: null, project: null, client: null, minutes: 60 },
    ]);
    expect(report.entries[1]).toMatchObject({ task: "Seals", client: "City" });
  });
});
