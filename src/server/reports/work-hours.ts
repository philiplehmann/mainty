/**
 * Work-hour report files. Every format carries the same records: the PDF and
 * the Excel workbook are working-time records as Art. 73 ArGV 1 and § 16 ArbZG
 * describe them (day by day: start, end, breaks, time worked, target and
 * overtime, absences, weekly totals); CSV, iCalendar and HR-XML hand the
 * time entries to other systems.
 */
import { weekdayShort } from "../../shared/availability";
import { csv } from "../../shared/csv";
import { getMondayISO } from "../../shared/dates";
import { formatMinutes } from "../../shared/timesheet";
import {
  decimalHours,
  isoDuration,
  type MemberWorkReport,
  type WorkDay,
  type WorkHoursReport,
  type WorkReportFormat,
  workIssueLabels,
  workRules,
} from "../../shared/work-hours";
import { renderCalendar } from "../ical";
import { xmlText as xml } from "./common";
import type { RenderedReport } from "./expense-report";
import { fit, PAGE, type Page, pdf, type TextItem, textWidth } from "./pdf";
import { type Cell, type Row, xlsx } from "./xlsx";
import { zip } from "./zip";

function fileName(report: WorkHoursReport, extension: string): string {
  const only = report.members.length === 1 ? report.members[0] : undefined;
  const who = only ? `-${only.memberId.replace(/[^A-Za-z0-9-]/g, "")}` : "";
  return `work-hours-${report.from}-to-${report.to}${who}.${extension}`;
}

function generatedLabel(iso: string): string {
  return `${iso.slice(0, 16).replace("T", " ")} UTC`;
}

const hours = (minutes: number | null) =>
  minutes === null ? "–" : formatMinutes(minutes);

function absenceText(day: WorkDay): string {
  return day.absences
    .map(
      (absence) =>
        `${absence.label}${absence.hours ? ` ${absence.hours}` : ""}${absence.pending ? " (pending)" : ""}`,
    )
    .join(", ");
}

const breaksText = (day: WorkDay) =>
  day.breaks.map((gap) => `${gap.start}–${gap.end}`).join(", ");

const issuesText = (day: WorkDay) =>
  day.issues
    .map((issue) => `${workIssueLabels[issue.kind]} (${issue.reference})`)
    .join("; ");

// ---------------------------------------------------------------- CSV

/** RFC 4180, one finished time entry per row, ISO 8601 dates and durations. */
function toCsv(report: WorkHoursReport): string {
  return csv([
    [
      "Member ID",
      "Member",
      "Date",
      "Start",
      "End",
      "Minutes",
      "Duration",
      "Project",
      "Client",
      "Task",
      "Issue",
      "Comment",
      "Entry ID",
    ],
    ...report.members.flatMap((member) =>
      member.entries.map((entry) => [
        member.memberId,
        member.name,
        entry.date,
        entry.start,
        entry.end,
        entry.minutes,
        isoDuration(entry.minutes),
        entry.project ?? "",
        entry.client ?? "",
        entry.task ?? "",
        entry.issue ?? "",
        entry.comment,
        entry.id,
      ]),
    ),
  ]);
}

// ---------------------------------------------------------------- Excel

const hoursCell = (minutes: number | null): Cell =>
  minutes === null ? null : { amount: decimalHours(minutes) };

function toXlsx(report: WorkHoursReport): Uint8Array<ArrayBuffer> {
  const rules = workRules[report.rules];
  const dailyRows: Row[] = [
    {
      cells: [
        "Member ID",
        "Member",
        "Date",
        "Day",
        "Start",
        "End",
        "Breaks",
        "Break (h)",
        "Worked (h)",
        "Target (h)",
        "Balance (h)",
        "Absence",
        "Notes",
      ],
      bold: true,
    },
    ...report.members.flatMap((member) =>
      member.days.map((day) => ({
        cells: [
          member.memberId,
          member.name,
          { date: day.date },
          weekdayShort[day.weekday] ?? "",
          day.start,
          day.end,
          breaksText(day) || null,
          hoursCell(day.breakMinutes),
          hoursCell(day.workedMinutes),
          hoursCell(day.targetMinutes),
          hoursCell(day.balanceMinutes),
          absenceText(day) || null,
          issuesText(day) || null,
        ] satisfies Cell[],
      })),
    ),
  ];
  const weeklyRows: Row[] = [
    {
      cells: [
        "Member ID",
        "Member",
        "Week",
        "From",
        "To",
        "Worked (h)",
        "Target (h)",
        "Balance (h)",
      ],
      bold: true,
    },
    ...report.members.flatMap((member) =>
      member.weeks.map((week) => ({
        cells: [
          member.memberId,
          member.name,
          week.week,
          { date: week.from },
          { date: week.to },
          hoursCell(week.workedMinutes),
          hoursCell(week.targetMinutes),
          hoursCell(week.balanceMinutes),
        ] satisfies Cell[],
      })),
    ),
  ];
  const entryRows: Row[] = [
    {
      cells: [
        "Member ID",
        "Member",
        "Date",
        "Start",
        "End",
        "Hours",
        "Project",
        "Client",
        "Task",
        "Issue",
        "Comment",
        "Entry ID",
      ],
      bold: true,
    },
    ...report.members.flatMap((member) =>
      member.entries.map((entry) => ({
        cells: [
          member.memberId,
          member.name,
          { date: entry.date },
          entry.start,
          entry.end,
          hoursCell(entry.minutes),
          entry.project,
          entry.client,
          entry.task,
          entry.issue,
          entry.comment || null,
          entry.id,
        ] satisfies Cell[],
      })),
    ),
  ];
  const header = 8; // row number of the totals header below
  // Formulas follow edits to the daily sheet.
  const sum = (column: string, row: number) =>
    `SUMIFS(Daily!$${column}:$${column},Daily!$A:$A,$A${row})`;
  const summaryRows: Row[] = [
    { cells: ["Working time record"], bold: true },
    { cells: ["Organization", report.organization] },
    { cells: ["Period", `${report.from} – ${report.to}`] },
    { cells: ["Rules checked", rules.label] },
    { cells: ["Legal basis", rules.source || "–"] },
    { cells: ["Retention", rules.retention || "–"] },
    { cells: ["Generated", generatedLabel(report.generatedAt)] },
    {
      cells: [
        "Member ID",
        "Member",
        "Weekly hours",
        "Worked (h)",
        "Target (h)",
        "Balance (h)",
        "Breaks (h)",
        "Days worked",
        "Absence days",
        "Rule notes",
      ],
      bold: true,
    },
    ...report.members.map((member, index) => {
      const row = header + 1 + index;
      const { totals } = member;
      return {
        cells: [
          member.memberId,
          member.name,
          member.weeklyHours,
          {
            formula: sum("I", row),
            value: decimalHours(totals.workedMinutes),
            format: "amount" as const,
          },
          totals.targetMinutes === null
            ? null
            : {
                formula: sum("J", row),
                value: decimalHours(totals.targetMinutes),
                format: "amount" as const,
              },
          totals.balanceMinutes === null
            ? null
            : {
                formula: `D${row}-E${row}`,
                value: decimalHours(totals.balanceMinutes),
                format: "amount" as const,
              },
          {
            formula: sum("H", row),
            value: decimalHours(totals.breakMinutes),
            format: "amount" as const,
          },
          totals.workedDays,
          totals.absenceDays,
          member.issues.length,
        ] satisfies Cell[],
      };
    }),
  ];
  return xlsx(
    [
      {
        name: "Summary",
        widths: [24, 24, 14, 12, 12, 12, 12, 12, 13, 12],
        rows: summaryRows,
      },
      {
        name: "Daily",
        widths: [24, 22, 12, 6, 8, 8, 24, 10, 11, 11, 11, 26, 48],
        rows: dailyRows,
        tableRows: dailyRows.length,
      },
      {
        name: "Weekly",
        widths: [24, 22, 10, 12, 12, 11, 11, 11],
        rows: weeklyRows,
        tableRows: weeklyRows.length,
      },
      {
        name: "Entries",
        widths: [24, 22, 12, 8, 8, 8, 24, 20, 24, 32, 40, 28],
        rows: entryRows,
        tableRows: entryRows.length,
      },
    ],
    `Working time record – ${report.organization}`,
  );
}

// ---------------------------------------------------------------- PDF

const MARGIN = 36;
const CONTENT = PAGE.width - 2 * MARGIN;
const BODY = 8.5;
const ROW = 13;
const FOOTER_Y = PAGE.height - 20;
const BOTTOM = PAGE.height - 44;
const PAD = 4;

interface Column {
  label: string;
  width: number;
  align?: "right";
}

interface PlacedColumn extends Column {
  x: number;
}

function place(columns: Column[]): PlacedColumn[] {
  let x = MARGIN;
  return columns.map((column) => {
    const placed = { ...column, x };
    x += column.width;
    return placed;
  });
}

const cellX = (column: PlacedColumn) =>
  column.align === "right" ? column.x + column.width - PAD : column.x + PAD;

function toPdf(report: WorkHoursReport): Uint8Array<ArrayBuffer> {
  const rules = workRules[report.rules];
  const notes: Column = { label: "Notes", width: 0 };
  const columns: Column[] = [
    { label: "Date", width: 58 },
    { label: "Day", width: 28 },
    { label: "Start", width: 36 },
    { label: "End", width: 36 },
    { label: "Breaks", width: 118 },
    { label: "Worked", width: 46, align: "right" },
    { label: "Target", width: 46, align: "right" },
    { label: "Balance", width: 50, align: "right" },
    { label: "Absence", width: 120 },
    notes,
  ];
  notes.width =
    CONTENT - columns.reduce((sum, column) => sum + column.width, 0);
  const table = place(columns);

  const pages: Page[] = [];
  const memberOfPage: string[] = [];
  let page!: Page;
  let y = 0;
  const text = (item: TextItem) => page.texts.push(item);

  function tableHeader() {
    page.rects.push({ x: MARGIN, y, width: CONTENT, height: 16, gray: 0.93 });
    for (const column of table)
      text({
        x: cellX(column),
        y: y + 11.5,
        text: column.label,
        size: 8,
        bold: true,
        align: column.align,
      });
    y += 16;
  }

  function newPage(member: MemberWorkReport, first: boolean) {
    page = { texts: [], lines: [], rects: [] };
    pages.push(page);
    memberOfPage.push(member.name);
    y = MARGIN;
    if (first) {
      text({
        x: MARGIN,
        y: y + 16,
        text: "Working time record",
        size: 18,
        bold: true,
      });
      text({
        x: PAGE.width - MARGIN,
        y: y + 16,
        text: `Generated ${generatedLabel(report.generatedAt)}`,
        size: 8,
        gray: 0.4,
        align: "right",
      });
      y += 34;
      text({ x: MARGIN, y, text: member.name, size: 12, bold: true });
      text({
        x: PAGE.width - MARGIN,
        y,
        text: report.organization,
        size: 10,
        bold: true,
        align: "right",
      });
      y += 15;
      const facts = [
        `Period: ${report.from} – ${report.to}`,
        member.email ? `Email: ${member.email}` : null,
        `Contract: ${member.weeklyHours === null ? "no weekly hours" : `${member.weeklyHours} h/week`}`,
        `Rules: ${rules.label}`,
        `ID: ${member.memberId}`,
      ].filter(Boolean);
      text({
        x: MARGIN,
        y,
        text: fit(facts.join("   ·   "), CONTENT, 8.5),
        size: 8.5,
        gray: 0.3,
      });
      y += 14;
    } else {
      text({
        x: MARGIN,
        y: y + 10,
        text: `${member.name} (continued)`,
        size: 10,
        bold: true,
      });
      y += 20;
    }
  }

  function ensure(
    member: MemberWorkReport,
    height: number,
    withHeader: boolean,
  ) {
    if (y + height <= BOTTOM) return;
    newPage(member, false);
    if (withHeader) tableHeader();
  }

  for (const member of report.members) {
    newPage(member, true);
    tableHeader();
    for (const week of member.weeks) {
      for (const day of member.days) {
        if (day.date < week.from || day.date > week.to) continue;
        ensure(member, ROW, true);
        const quiet =
          !day.workedMinutes && !day.absences.length && !day.targetMinutes;
        const values = [
          day.date,
          weekdayShort[day.weekday] ?? "",
          day.start ?? "",
          day.end ?? "",
          breaksText(day),
          day.workedMinutes ? formatMinutes(day.workedMinutes) : "",
          day.targetMinutes ? formatMinutes(day.targetMinutes) : "",
          day.balanceMinutes ? formatMinutes(day.balanceMinutes) : "",
          absenceText(day),
          issuesText(day),
        ];
        table.forEach((column, i) => {
          const value = values[i];
          if (!value) return;
          text({
            x: cellX(column),
            y: y + 9.5,
            text: fit(value, column.width - 2 * PAD, BODY, i === 9),
            size: BODY,
            align: column.align,
            gray: quiet ? 0.55 : 0,
            bold: i === 9,
          });
        });
        y += ROW;
        page.lines.push({
          x1: MARGIN,
          y1: y,
          x2: MARGIN + CONTENT,
          y2: y,
          gray: 0.88,
          width: 0.4,
        });
      }
      // Weekly total.
      ensure(member, ROW + 2, true);
      page.rects.push({
        x: MARGIN,
        y,
        width: CONTENT,
        height: ROW + 2,
        gray: 0.96,
      });
      const weekValues: (string | null)[] = [
        `Week ${week.week.slice(-2)}`,
        null,
        null,
        null,
        null,
        formatMinutes(week.workedMinutes),
        week.targetMinutes === null ? "" : formatMinutes(week.targetMinutes),
        week.balanceMinutes === null ? "" : formatMinutes(week.balanceMinutes),
        null,
        member.issues
          .filter(
            (issue) =>
              issue.kind === "weekly" && issue.date === getMondayISO(week.from),
          )
          .map((issue) => `${workIssueLabels[issue.kind]} (${issue.reference})`)
          .join("; ") || null,
      ];
      table.forEach((column, i) => {
        const value = weekValues[i];
        if (!value) return;
        text({
          x: cellX(column),
          y: y + 10.5,
          text: fit(
            value,
            (i === 0 ? 200 : column.width) - 2 * PAD,
            BODY,
            true,
          ),
          size: BODY,
          bold: true,
          align: column.align,
        });
      });
      y += ROW + 2;
    }

    // Totals, projects, statutory notes and signatures.
    const { totals } = member;
    const summary: [string, string][] = [
      ["Worked", `${hours(totals.workedMinutes)} h`],
      [
        "Target",
        totals.targetMinutes === null
          ? "–"
          : `${hours(totals.targetMinutes)} h`,
      ],
      [
        "Balance (overtime)",
        totals.balanceMinutes === null
          ? "–"
          : `${hours(totals.balanceMinutes)} h`,
      ],
      ["Breaks", `${hours(totals.breakMinutes)} h`],
      ["Days worked", String(totals.workedDays)],
      ["Absence days", String(totals.absenceDays)],
    ];
    const projectLines = member.projects.slice(0, 8);
    const issueLines = member.issues.slice(0, 12);
    const needed =
      30 +
      summary.length * 12 +
      (projectLines.length ? 20 + projectLines.length * 12 : 0) +
      (rules.source ? 24 + issueLines.length * 11 : 0) +
      70;
    if (y + Math.min(needed, BOTTOM - MARGIN - 40) > BOTTOM)
      newPage(member, false);
    y += 20;
    const columnTop = y;
    text({ x: MARGIN, y, text: "Totals", size: 10, bold: true });
    y += 6;
    for (const [label, value] of summary) {
      y += 12;
      text({ x: MARGIN, y, text: label, size: BODY, gray: 0.3 });
      text({
        x: MARGIN + 190,
        y,
        text: value,
        size: BODY,
        bold: true,
        align: "right",
      });
    }
    let left = y;
    if (projectLines.length) {
      y = columnTop;
      const x = MARGIN + 240;
      text({ x, y, text: "By project", size: 10, bold: true });
      y += 6;
      for (const project of projectLines) {
        y += 12;
        text({
          x,
          y,
          text: fit(project.project ?? "No project", 200, BODY),
          size: BODY,
          gray: 0.3,
        });
        text({
          x: x + 260,
          y,
          text: `${hours(project.minutes)} h`,
          size: BODY,
          bold: true,
          align: "right",
        });
      }
      left = Math.max(left, y);
    }
    y = left;
    if (rules.source) {
      y += 22;
      text({
        x: MARGIN,
        y,
        text: issueLines.length
          ? `Checked against ${rules.label}: ${member.issues.length} ${member.issues.length === 1 ? "note" : "notes"}`
          : `Checked against ${rules.label}: no limits exceeded`,
        size: 10,
        bold: true,
      });
      for (const issue of issueLines) {
        y += 11;
        text({
          x: MARGIN,
          y,
          text: fit(
            `${issue.date}  ${workIssueLabels[issue.kind]}: ${issue.message} (${issue.reference})`,
            CONTENT,
            8,
          ),
          size: 8,
        });
      }
      if (member.issues.length > issueLines.length) {
        y += 11;
        text({
          x: MARGIN,
          y,
          text: `… and ${member.issues.length - issueLines.length} more, listed by day above.`,
          size: 8,
          gray: 0.4,
        });
      }
      y += 12;
      text({
        x: MARGIN,
        y,
        text: fit(`${rules.source}. ${rules.retention}`, CONTENT, 7.5),
        size: 7.5,
        gray: 0.45,
      });
    }
    // Signatures.
    if (y + 50 > BOTTOM) newPage(member, false);
    y += 40;
    for (const [index, label] of ["Employee", "Employer"].entries()) {
      const x = MARGIN + index * (CONTENT / 2);
      page.lines.push({
        x1: x,
        y1: y,
        x2: x + CONTENT / 2 - 40,
        y2: y,
        gray: 0.3,
        width: 0.6,
      });
      text({
        x,
        y: y + 11,
        text: `${label}: date and signature`,
        size: 8,
        gray: 0.4,
      });
    }
  }

  if (!report.members.length) {
    page = { texts: [], lines: [], rects: [] };
    pages.push(page);
    memberOfPage.push("");
    text({
      x: MARGIN,
      y: MARGIN + 16,
      text: "Working time record",
      size: 18,
      bold: true,
    });
    text({
      x: MARGIN,
      y: MARGIN + 50,
      text: "Nobody to report on in this period.",
      size: BODY,
      gray: 0.4,
    });
  }

  pages.forEach((p, index) => {
    const label = `Page ${index + 1} of ${pages.length}`;
    const footer = [
      report.organization,
      "Working time record",
      memberOfPage[index],
      `${report.from} – ${report.to}`,
    ]
      .filter(Boolean)
      .join(" · ");
    p.texts.push(
      {
        x: MARGIN,
        y: FOOTER_Y,
        text: fit(footer, CONTENT - textWidth(label, 8) - 20, 8),
        size: 8,
        gray: 0.45,
      },
      {
        x: PAGE.width - MARGIN,
        y: FOOTER_Y,
        text: label,
        size: 8,
        gray: 0.45,
        align: "right",
      },
    );
  });
  return pdf(pages, { title: `Working time record – ${report.organization}` });
}

// ---------------------------------------------------------------- iCalendar

/** RFC 5545: one event per entry, in floating local time as recorded. */
function toIcs(report: WorkHoursReport): string {
  return renderCalendar({
    name: `Work hours – ${report.organization}`,
    now: new Date(report.generatedAt),
    events: report.members.flatMap((member) =>
      member.entries.map((entry) => ({
        uid: `${entry.id}@${report.organizationId}`,
        summary: [
          report.members.length > 1 ? member.name : null,
          [entry.project, entry.task].filter(Boolean).join(" – ") || "Work",
        ]
          .filter(Boolean)
          .join(": "),
        description: entry.comment || undefined,
        date: entry.date,
        time: entry.start,
        durationMinutes: entry.minutes,
      })),
    ),
  });
}

// ---------------------------------------------------------------- HR-XML

/** "2026-03-02" and "17:30" (or "24:00") as an XML date-time. */
function dateTime(date: string, time: string): string {
  if (time !== "24:00") return `${date}T${time}:00`;
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return `${next.toISOString().slice(0, 10)}T00:00:00`;
}

/**
 * An HR Open Standards (HR-XML 3) `TimeCard` for one person: the period and a
 * reported item per entry, with the project as its cost allocation.
 */
export function timeCard(
  report: WorkHoursReport,
  member: MemberWorkReport,
): string {
  const items = member.entries.map((entry) =>
    [
      "<TimeCardReportedItem>",
      `<ID>${xml(entry.id)}</ID>`,
      entry.projectId
        ? `<CostAllocation><AllocationID>${xml(entry.projectId)}</AllocationID><AllocationPercentage>100</AllocationPercentage></CostAllocation>`
        : "",
      "<TimeInterval>",
      "<TimeIntervalTypeCode>Regular</TimeIntervalTypeCode>",
      "<FreeFormEffectivePeriod>",
      `<StartDate><FormattedDateTime>${dateTime(entry.date, entry.start)}</FormattedDateTime></StartDate>`,
      `<EndDate><FormattedDateTime>${dateTime(entry.date, entry.end)}</FormattedDateTime></EndDate>`,
      `<oa:Duration>${isoDuration(entry.minutes)}</oa:Duration>`,
      "</FreeFormEffectivePeriod>",
      [entry.project, entry.task, entry.comment].some(Boolean)
        ? `<Comment>${xml([entry.project, entry.task, entry.comment].filter(Boolean).join(" – "))}</Comment>`
        : "",
      "</TimeInterval>",
      "</TimeCardReportedItem>",
    ].join(""),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<TimeCard xmlns="http://www.hr-xml.org/3" xmlns:oa="http://www.openapplications.org/oagis/9" languageCode="en">',
    `<DocumentID>${xml(`${report.organizationId}-${member.memberId}-${report.from}-${report.to}`)}</DocumentID>`,
    "<ReportedResource><SpecifiedPerson>",
    `<PersonID>${xml(member.memberId)}</PersonID>`,
    `<PersonName><FormattedName>${xml(member.name)}</FormattedName></PersonName>`,
    "</SpecifiedPerson></ReportedResource>",
    "<ReportedPeriod>",
    `<StartDate><FormattedDateTime>${report.from}</FormattedDateTime></StartDate>`,
    `<EndDate><FormattedDateTime>${report.to}</FormattedDateTime></EndDate>`,
    "</ReportedPeriod>",
    ...items,
    "</TimeCard>",
    "",
  ].join("\n");
}

/** One time card, or a ZIP with one per person. */
function toHrXml(report: WorkHoursReport): RenderedReport {
  const [only] = report.members;
  if (report.members.length === 1 && only)
    return {
      body: timeCard(report, only),
      type: "application/xml; charset=utf-8",
      fileName: fileName(report, "xml"),
    };
  return {
    body: zip(
      report.members.map((member) => ({
        name: `timecard-${member.memberId.replace(/[^A-Za-z0-9-]/g, "")}.xml`,
        data: timeCard(report, member),
      })),
    ),
    type: "application/zip",
    fileName: fileName(report, "hr-xml.zip"),
  };
}

export function renderWorkReport(
  report: WorkHoursReport,
  format: Exclude<WorkReportFormat, "json">,
): RenderedReport {
  switch (format) {
    case "csv":
      return {
        body: toCsv(report),
        type: "text/csv; charset=utf-8",
        fileName: fileName(report, "csv"),
      };
    case "xlsx":
      return {
        body: toXlsx(report),
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        fileName: fileName(report, "xlsx"),
      };
    case "pdf":
      return {
        body: toPdf(report),
        type: "application/pdf",
        fileName: fileName(report, "pdf"),
      };
    case "ics":
      return {
        body: toIcs(report),
        type: "text/calendar; charset=utf-8",
        fileName: fileName(report, "ics"),
      };
    case "hr-xml":
      return toHrXml(report);
  }
}
