import { describe, expect, test } from "bun:test";
import { formatTimeOfDay, parseTimeOfDay } from "./time-format";

describe("parseTimeOfDay", () => {
  test.each([
    ["17:30", "17:30"],
    ["7:05", "07:05"],
    ["1730", "17:30"],
    ["930", "09:30"],
    ["17", "17:00"],
    ["17.30", "17:30"],
    ["17h30", "17:30"],
    ["5:30 PM", "17:30"],
    ["5pm", "17:00"],
    ["5:30 p.m.", "17:30"],
    ["12 am", "00:00"],
    ["12:15 PM", "12:15"],
    ["24:00", "24:00"],
    ["  ", ""],
  ])("reads %p as %p", (text, expected) => {
    expect(parseTimeOfDay(text)).toBe(expected);
  });

  test.each(["25:00", "17:60", "13 pm", "0 am", "abc", "17:", "24:30"])(
    "rejects %p",
    (text) => {
      expect(parseTimeOfDay(text)).toBeNull();
    },
  );

  test("with 12-hour times, morning or evening must be clear", () => {
    expect(parseTimeOfDay("5:30", "12")).toBeNull();
    expect(parseTimeOfDay("930", "12")).toBeNull();
    expect(parseTimeOfDay("5:30 pm", "12")).toBe("17:30");
    expect(parseTimeOfDay("05:30", "12")).toBe("05:30");
    expect(parseTimeOfDay("17:30", "12")).toBe("17:30");
    expect(parseTimeOfDay("12:00", "12")).toBe("12:00");
  });
});

describe("formatTimeOfDay", () => {
  test("shows 24-hour times as stored", () => {
    expect(formatTimeOfDay("07:05", "24")).toBe("07:05");
  });

  test("shows 12-hour times with AM or PM", () => {
    expect(formatTimeOfDay("00:00", "12")).toBe("12:00 AM");
    expect(formatTimeOfDay("12:30", "12")).toBe("12:30 PM");
    expect(formatTimeOfDay("17:30", "12")).toBe("5:30 PM");
  });

  test("keeps end of day and half-typed text as is", () => {
    expect(formatTimeOfDay("24:00", "12")).toBe("24:00");
    expect(formatTimeOfDay("17:", "12")).toBe("17:");
  });

  test("every 12-hour spelling reads back to the same time", () => {
    for (let minutes = 0; minutes < 24 * 60; minutes += 15) {
      const clock = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
      expect(parseTimeOfDay(formatTimeOfDay(clock, "12"), "12")).toBe(clock);
    }
  });
});
