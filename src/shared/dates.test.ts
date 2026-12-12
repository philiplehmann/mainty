import { describe, expect, test } from "bun:test";
import {
  addMonthsISO,
  compactISODate,
  lastDayOfMonthISO,
  localDateISO,
  localTimeHHMM,
  monthBounds,
  toClock,
  toISODate,
  yearBounds,
} from "./dates";

describe("date helpers", () => {
  test("format dates and times", () => {
    expect(toISODate(new Date(Date.UTC(2026, 0, 5)))).toBe("2026-01-05");
    const local = new Date(2026, 2, 4, 7, 9);
    expect(localDateISO(local)).toBe("2026-03-04");
    expect(localTimeHHMM(local)).toBe("07:09");
    expect(toClock("08:30:00")).toBe("08:30");
    expect(compactISODate("2026-03-04")).toBe("20260304");
  });

  test("month arithmetic crosses year ends", () => {
    expect(addMonthsISO("2026-12", 1)).toBe("2027-01-01");
    expect(addMonthsISO("2026-01-01", -1)).toBe("2025-12-01");
    expect(lastDayOfMonthISO("2028-02")).toBe("2028-02-29");
    expect(lastDayOfMonthISO("2026-12")).toBe("2026-12-31");
  });

  test("month and year bounds", () => {
    expect(monthBounds("2026-04-17")).toEqual({
      from: "2026-04-01",
      to: "2026-04-30",
    });
    expect(monthBounds("2026-02")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(yearBounds("2026-04-17")).toEqual({
      from: "2026-01-01",
      to: "2026-12-31",
    });
  });
});
