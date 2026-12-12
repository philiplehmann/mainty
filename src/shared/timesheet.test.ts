import { describe, expect, test } from "bun:test";
import { weeklySchedule } from "./availability";
import {
  entryMinutes,
  formatMinutes,
  overlappingEntry,
  summarizeTime,
  targetMinutes,
} from "./timesheet";
import type { Absence, TimeEntry } from "./types";

// Mon–Fri, 40 hours: an 8-hour day.
const ada = { id: "ada", schedule: weeklySchedule(), weeklyHours: 40 };

function entry(overrides: Partial<TimeEntry> = {}): TimeEntry {
  return {
    id: "e1",
    memberId: "ada",
    date: "2026-10-05",
    startTime: "08:00",
    endTime: "12:00",
    comment: "",
    projectId: null,
    taskId: null,
    ...overrides,
  };
}

function absence(overrides: Partial<Absence> = {}): Absence {
  return {
    id: "a1",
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

describe("targetMinutes", () => {
  test("spreads the weekly contract over the working days", () => {
    expect(targetMinutes(ada, [], "2026-10-05")).toBe(480);
    expect(targetMinutes(ada, [], "2026-10-10")).toBe(0);
    const partTime = {
      ...ada,
      schedule: weeklySchedule([0, 1]),
      weeklyHours: 16,
    };
    expect(targetMinutes(partTime, [], "2026-10-05")).toBe(480);
  });

  test("is null without contract hours", () => {
    expect(
      targetMinutes({ ...ada, weeklyHours: null }, [], "2026-10-05"),
    ).toBeNull();
  });

  test("credits absences for the share of the day they cover", () => {
    expect(targetMinutes(ada, [absence()], "2026-10-06")).toBe(0);
    const morning = absence({
      type: "sick",
      startTime: "08:00",
      endTime: "12:00",
    });
    // All-day schedule: 4 of the contract's 8 hours.
    expect(targetMinutes(ada, [morning], "2026-10-06")).toBe(240);
    expect(
      targetMinutes(ada, [absence({ memberId: "linus" })], "2026-10-06"),
    ).toBe(480);
  });
});

describe("summarizeTime", () => {
  test("balances finished entries against the target", () => {
    const entries = [
      entry({ id: "mon-am" }),
      entry({ id: "mon-pm", startTime: "13:00", endTime: "18:30" }),
      entry({ id: "running", date: "2026-10-07", endTime: null }),
      entry({ id: "outside", date: "2026-10-12" }),
      entry({ id: "linus", memberId: "linus" }),
    ];
    // Mon 9.5 h worked; Tue holiday; Wed target 8 h, timer still running.
    expect(
      summarizeTime(ada, [absence()], entries, "2026-10-05", "2026-10-07"),
    ).toEqual({
      workedMinutes: 570,
      targetMinutes: 960,
      balanceMinutes: -390,
    });
  });

  test("reports worked time only without contract hours", () => {
    expect(
      summarizeTime(
        { ...ada, weeklyHours: null },
        [],
        [entry()],
        "2026-10-05",
        "2026-10-05",
      ),
    ).toEqual({
      workedMinutes: 240,
      targetMinutes: null,
      balanceMinutes: null,
    });
  });
});

describe("entries", () => {
  test("measure minutes, counting a running entry up to now", () => {
    expect(entryMinutes(entry({ endTime: "24:00", startTime: "22:30" }))).toBe(
      90,
    );
    expect(entryMinutes(entry({ endTime: null }))).toBe(0);
    expect(entryMinutes(entry({ endTime: null }), "09:15")).toBe(75);
  });

  test("detect overlaps on the same date for the same person", () => {
    const first = entry();
    const existing = [
      first,
      entry({ id: "open", startTime: "18:00", endTime: null }),
    ];
    const at = (startTime: string, endTime: string | null, overrides = {}) =>
      overlappingEntry(existing, {
        ...entry(),
        startTime,
        endTime,
        ...overrides,
      })?.id;
    expect(at("12:00", "13:00")).toBeUndefined();
    expect(at("11:59", "13:00")).toBe("e1");
    expect(at("19:00", "20:00")).toBe("open");
    expect(at("09:00", "10:00", { memberId: "linus" })).toBeUndefined();
    expect(overlappingEntry(existing, first, "e1")).toBeUndefined();
  });

  test("format as hours and minutes", () => {
    expect(formatMinutes(450)).toBe("7:30");
    expect(formatMinutes(-45)).toBe("-0:45");
    expect(formatMinutes(0)).toBe("0:00");
  });
});
