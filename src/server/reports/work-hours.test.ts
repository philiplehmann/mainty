import { describe, expect, test } from "bun:test";
import { weeklySchedule } from "../../shared/availability";
import type { TimeEntry } from "../../shared/types";
import {
  memberWorkReport,
  type WorkHoursReport,
} from "../../shared/work-hours";
import { renderWorkReport, timeCard } from "./work-hours";

const entry = (
  id: string,
  memberId: string,
  date: string,
  startTime: string,
  endTime: string,
  projectId: string | null = null,
): TimeEntry => ({
  id,
  memberId,
  date,
  startTime,
  endTime,
  comment: "Pumps, =checked",
  projectId,
  taskId: null,
});

const entries = [
  entry("time-1", "ada", "2026-03-02", "08:00", "12:00", "p1"),
  entry("time-2", "ada", "2026-03-02", "12:45", "17:30"),
  entry("time-3", "grace", "2026-03-03", "22:00", "24:00"),
];
const names = {
  projects: new Map([["p1", { name: "Pump station", client: "City" }]]),
  tasks: new Map(),
};

const report: WorkHoursReport = {
  organization: "Facility & Co",
  organizationId: "facility",
  from: "2026-03-02",
  to: "2026-03-08",
  rules: "ch-arg",
  generatedAt: "2026-03-09T08:00:00.000Z",
  members: ["ada", "grace"].map((id) =>
    memberWorkReport(
      {
        id,
        name: id === "ada" ? "Ada Lovelace" : "Grace Hopper",
        email: null,
        schedule: weeklySchedule(),
        weeklyHours: 40,
      },
      [],
      entries,
      "2026-03-02",
      "2026-03-08",
      "ch-arg",
      names,
    ),
  ),
};

const text = (body: string | Uint8Array) =>
  typeof body === "string" ? body : new TextDecoder().decode(body);

/** Entry names of a ZIP archive, from its central directory. */
function zipNames(archive: Uint8Array): string[] {
  const view = new DataView(archive.buffer, archive.byteOffset);
  const end = archive.byteLength - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const length = view.getUint16(at + 28, true);
    names.push(text(archive.slice(at + 46, at + 46 + length)));
    at += 46 + length + view.getUint16(at + 30, true);
  }
  return names;
}

describe("work-hour report files", () => {
  test("CSV has one row per entry with ISO durations", () => {
    const rendered = renderWorkReport(report, "csv");
    expect(rendered.fileName).toBe("work-hours-2026-03-02-to-2026-03-08.csv");
    const lines = text(rendered.body).trim().split("\r\n");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe(
      '"ada","Ada Lovelace","2026-03-02","08:00","12:00","240","PT4H","Pump station","City","","","Pumps, =checked","time-1"',
    );
    expect(lines[3]).toContain('"24:00","120","PT2H"');
  });

  test("Excel has summary, daily, weekly and entries sheets", () => {
    const rendered = renderWorkReport(report, "xlsx");
    const body = rendered.body as Uint8Array;
    expect(text(body.slice(0, 2))).toBe("PK");
    expect(zipNames(body)).toContain("xl/worksheets/sheet4.xml");
  });

  test("PDF is a working time record per person", () => {
    const rendered = renderWorkReport(report, "pdf");
    const body = rendered.body as Uint8Array;
    const raw = new TextDecoder("latin1").decode(body);
    expect(raw.startsWith("%PDF-1.4")).toBe(true);
    // Two people, one page each.
    expect(raw).toContain("/Count 2");
    expect(raw.trimEnd().endsWith("%%EOF")).toBe(true);
  });

  test("iCalendar has an event per entry in local time", () => {
    const calendar = text(renderWorkReport(report, "ics").body);
    expect(calendar.match(/BEGIN:VEVENT/g)).toHaveLength(3);
    expect(calendar).toContain("UID:time-1@facility");
    expect(calendar).toContain("DTSTART:20260302T080000");
    expect(calendar).toContain("DURATION:PT240M");
    expect(calendar).toContain("SUMMARY:Ada Lovelace: Pump station");
  });

  test("HR-XML is a time card per person, zipped for several", () => {
    const [ada, grace] = report.members;
    if (!ada || !grace) throw new Error("missing members");
    const card = timeCard(report, ada);
    expect(card).toContain('<TimeCard xmlns="http://www.hr-xml.org/3"');
    expect(card).toContain("<PersonID>ada</PersonID>");
    expect(card).toContain("<CostAllocation><AllocationID>p1</AllocationID>");
    expect(card).toContain(
      "<StartDate><FormattedDateTime>2026-03-02T08:00:00</FormattedDateTime></StartDate>",
    );
    expect(card).toContain("<oa:Duration>PT4H45M</oa:Duration>");
    expect(card).toContain("<Comment>Pump station – Pumps, =checked</Comment>");
    // Midnight is the start of the next day.
    expect(timeCard(report, grace)).toContain("2026-03-04T00:00:00");

    const single = renderWorkReport({ ...report, members: [ada] }, "hr-xml");
    expect(single.fileName).toBe("work-hours-2026-03-02-to-2026-03-08-ada.xml");
    const both = renderWorkReport(report, "hr-xml");
    expect(both.type).toBe("application/zip");
    expect(zipNames(both.body as Uint8Array)).toEqual([
      "timecard-ada.xml",
      "timecard-grace.xml",
    ]);
  });
});
