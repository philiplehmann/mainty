import { describe, expect, test } from "bun:test";
import { escapeText, foldLine, renderCalendar } from "./ical";

describe("escapeText", () => {
  test("escapes backslashes, separators and newlines", () => {
    expect(escapeText("a\\b;c,d\ne")).toBe(String.raw`a\\b\;c\,d\ne`);
  });
});

describe("foldLine", () => {
  test("leaves short lines alone", () => {
    expect(foldLine("SUMMARY:Short")).toBe("SUMMARY:Short");
  });

  test("folds long lines at 75 octets without splitting characters", () => {
    const line = `SUMMARY:${"ä".repeat(80)}`;
    const parts = foldLine(line).split("\r\n");
    const encoder = new TextEncoder();
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts)
      expect(encoder.encode(part).length).toBeLessThanOrEqual(75);
    expect(parts.slice(1).every((part) => part.startsWith(" "))).toBe(true);
    expect(
      parts.map((part, index) => (index ? part.slice(1) : part)).join(""),
    ).toBe(line);
  });
});

describe("renderCalendar", () => {
  const now = new Date("2026-11-29T10:00:00Z");

  test("uses CRLF and an exclusive end date for all-day events", () => {
    const ics = renderCalendar({
      name: "Test",
      now,
      events: [
        {
          uid: "absence-1@test",
          summary: "Holiday",
          startDate: "2026-12-30",
          endDate: "2026-12-31",
        },
      ],
    });
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replaceAll("\r\n", "").includes("\n")).toBe(false);
    expect(ics).toContain("DTSTART;VALUE=DATE:20261230\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20270101\r\n");
    expect(ics).toContain("DTSTAMP:20261129T100000Z\r\n");
  });

  test("writes timed events in floating local time with a duration", () => {
    const ics = renderCalendar({
      name: "Test",
      now,
      events: [
        {
          uid: "occurrence-1@test",
          summary: "Backup check",
          date: "2026-12-01",
          time: "09:30",
          durationMinutes: 30,
        },
      ],
    });
    expect(ics).toContain("DTSTART:20261201T093000\r\n");
    expect(ics).toContain("DURATION:PT30M\r\n");
    expect(ics).not.toContain("RRULE");
  });

  test("repeats timed events daily when they span several dates", () => {
    const ics = renderCalendar({
      name: "Test",
      now,
      events: [
        {
          uid: "absence-2@test",
          summary: "Other",
          date: "2027-01-04",
          time: "08:00",
          durationMinutes: 240,
          dailyCount: 12,
        },
      ],
    });
    expect(ics).toContain("DTSTART:20270104T080000\r\n");
    expect(ics).toContain("RRULE:FREQ=DAILY;COUNT=12\r\n");
  });
});
