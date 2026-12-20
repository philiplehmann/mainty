/**
 * Work-hour reports: each person's working time per day and week, with the
 * contents labour law asks working-time records to show and checks of the
 * statutory limits.
 *
 * - Switzerland, Art. 46 ArG with Art. 73 ArGV 1: daily and weekly working
 *   time actually worked including overtime, its position in the day (start
 *   and end) and breaks of half an hour or more; records are kept for at least
 *   five years.
 * - Germany, § 16 (2) ArbZG as read by the Federal Labour Court (BAG,
 *   13 Sept 2022, 1 ABR 22/21) and § 17 MiLoG: start, end and duration of each
 *   day's working time; kept for at least two years.
 *
 * Breaks are the gaps of at least 15 minutes between someone's entries on a
 * day: shorter interruptions don't count as breaks under either law.
 */
import { isEffective } from "./absence-review";
import { absenceDaysOn, absenceTypeLabel, toMinutes } from "./availability";
import { addDaysISO, getMondayISO, getWeekdayIndex } from "./dates";
import { entryMinutes, targetMinutes } from "./timesheet";
import type { Absence, AbsenceType, TimeEntry, WorkSchedule } from "./types";

export const workRuleSets = ["ch-arg", "de-arbzg", "none"] as const;
export type WorkRuleSet = (typeof workRuleSets)[number];

export const workReportFormats = [
  "json",
  "pdf",
  "xlsx",
  "csv",
  "ics",
  "hr-xml",
] as const;
export type WorkReportFormat = (typeof workReportFormats)[number];

/** Reports cover at most a year (plus a day, for leap years). */
export const MAX_REPORT_DAYS = 366;

/** Interruptions shorter than this are not breaks (ArG and ArbZG alike). */
const MIN_BREAK_MINUTES = 15;

interface BreakRule {
  /** Applies when the day's working time is more than this. */
  afterMinutes: number;
  breakMinutes: number;
}

export interface WorkRules {
  label: string;
  /** Where the limits come from, for the report's footnote. */
  source: string;
  /** Longest to shortest working day. */
  breaks: BreakRule[];
  breakRef: string;
  minRestMinutes: number | null;
  restRef: string;
  maxDailyMinutes: number | null;
  dailyRef: string;
  /** Longest span from the first start to the last end of a day. */
  maxSpanMinutes: number | null;
  spanRef: string;
  maxWeeklyMinutes: number | null;
  weeklyRef: string;
  /** How long the law asks for the records to be kept. */
  retention: string;
}

export const workRules: Record<WorkRuleSet, WorkRules> = {
  "ch-arg": {
    label: "Switzerland (ArG)",
    source:
      "Swiss Labour Act (ArG) Art. 9, 10, 15, 15a and 46; Ordinance 1 (ArGV 1) Art. 73",
    breaks: [
      { afterMinutes: 9 * 60, breakMinutes: 60 },
      { afterMinutes: 7 * 60, breakMinutes: 30 },
      { afterMinutes: 5.5 * 60, breakMinutes: 15 },
    ],
    breakRef: "Art. 15 ArG",
    minRestMinutes: 11 * 60,
    restRef: "Art. 15a ArG",
    maxDailyMinutes: null,
    dailyRef: "",
    maxSpanMinutes: 14 * 60,
    spanRef: "Art. 10 para. 3 ArG",
    // 45 hours for industry, office, technical and large retail staff.
    maxWeeklyMinutes: 45 * 60,
    weeklyRef: "Art. 9 ArG",
    retention: "Keep for at least 5 years (Art. 73 para. 2 ArGV 1).",
  },
  "de-arbzg": {
    label: "Germany (ArbZG)",
    source: "German Working Hours Act (ArbZG) § 3, 4, 5 and 16; MiLoG § 17",
    breaks: [
      { afterMinutes: 9 * 60, breakMinutes: 45 },
      { afterMinutes: 6 * 60, breakMinutes: 30 },
    ],
    breakRef: "§ 4 ArbZG",
    minRestMinutes: 11 * 60,
    restRef: "§ 5 ArbZG",
    maxDailyMinutes: 10 * 60,
    dailyRef: "§ 3 ArbZG",
    maxSpanMinutes: null,
    spanRef: "",
    // Six working days of at most ten hours.
    maxWeeklyMinutes: 60 * 60,
    weeklyRef: "§ 3 ArbZG",
    retention: "Keep for at least 2 years (§ 16 para. 2 ArbZG, § 17 MiLoG).",
  },
  none: {
    label: "No statutory checks",
    source: "",
    breaks: [],
    breakRef: "",
    minRestMinutes: null,
    restRef: "",
    maxDailyMinutes: null,
    dailyRef: "",
    maxSpanMinutes: null,
    spanRef: "",
    maxWeeklyMinutes: null,
    weeklyRef: "",
    retention: "",
  },
};

export type WorkIssueKind = "break" | "rest" | "daily" | "span" | "weekly";

interface WorkIssue {
  kind: WorkIssueKind;
  /** The day, or the Monday of the week for weekly limits. */
  date: string;
  message: string;
  /** The provision, e.g. "Art. 15 ArG". */
  reference: string;
}

interface WorkInterval {
  /** "HH:MM" */
  start: string;
  /** "HH:MM"; "24:00" ends at midnight. */
  end: string;
}

interface WorkAbsence {
  type: AbsenceType;
  label: string;
  /** "08:00–12:00" for part of a day; null for the whole day. */
  hours: string | null;
  pending: boolean;
  /** Working days the absence takes on this date (0–1). */
  days: number;
}

export interface WorkDay {
  date: string;
  /** 0 Monday … 6 Sunday. */
  weekday: number;
  /** Uninterrupted stretches of work, entries that touch merged. */
  intervals: WorkInterval[];
  /** First start and last end; null without work. */
  start: string | null;
  end: string | null;
  workedMinutes: number;
  /** Gaps of at least 15 minutes between the intervals. */
  breaks: WorkInterval[];
  breakMinutes: number;
  /** Null without contract hours. */
  targetMinutes: number | null;
  balanceMinutes: number | null;
  absences: WorkAbsence[];
  /** Rest since the previous working day's end; null if it isn't known. */
  restMinutes: number | null;
  issues: WorkIssue[];
}

interface WorkWeek {
  /** ISO 8601 week, e.g. "2026-W51". */
  week: string;
  /** Its Monday and Sunday, clipped to the report period. */
  from: string;
  to: string;
  workedMinutes: number;
  targetMinutes: number | null;
  balanceMinutes: number | null;
}

/** A finished time entry as the report lists it. */
interface WorkEntry {
  id: string;
  date: string;
  start: string;
  end: string;
  minutes: number;
  comment: string;
  projectId: string | null;
  project: string | null;
  client: string | null;
  taskId: string | null;
  task: string | null;
  issue: string | null;
}

interface WorkProjectTotal {
  /** Null for time not booked to a project. */
  projectId: string | null;
  project: string | null;
  client: string | null;
  minutes: number;
}

interface WorkTotals {
  workedMinutes: number;
  targetMinutes: number | null;
  balanceMinutes: number | null;
  /** Days with time recorded. */
  workedDays: number;
  /** Working days taken by absences. */
  absenceDays: number;
  breakMinutes: number;
}

export interface MemberWorkReport {
  memberId: string;
  name: string;
  email: string | null;
  /** Contracted weekly hours; null without a contract. */
  weeklyHours: number | null;
  /** Every date of the period, in order. */
  days: WorkDay[];
  weeks: WorkWeek[];
  entries: WorkEntry[];
  projects: WorkProjectTotal[];
  totals: WorkTotals;
  issues: WorkIssue[];
}

export interface WorkHoursReport {
  organization: string;
  /** The organization's slug, a stable identifier for other systems. */
  organizationId: string;
  from: string;
  to: string;
  rules: WorkRuleSet;
  /** ISO timestamp. */
  generatedAt: string;
  members: MemberWorkReport[];
}

export interface ReportMember {
  id: string;
  name: string;
  email: string | null;
  schedule: WorkSchedule;
  weeklyHours: number | null;
}

/** What a booking is called, by project or task ID. */
export interface BookingNames {
  projects: Map<string, { name: string; client: string }>;
  tasks: Map<string, { name: string; issue: string | null }>;
}

/** "7:30 h", "-0:45 h" style hours as a decimal, rounded to hundredths. */
export function decimalHours(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}

/** ISO 8601 duration, e.g. "PT7H30M"; "PT0M" for nothing. */
export function isoDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `PT${rest}M`;
  return `PT${hours}H${rest ? `${rest}M` : ""}`;
}

/** The ISO 8601 week of a date, e.g. "2026-W01". */
export function isoWeek(date: string): string {
  // The week belongs to the year of its Thursday.
  const thursday = addDaysISO(getMondayISO(date), 3);
  const year = thursday.slice(0, 4);
  const firstThursday = addDaysISO(getMondayISO(`${year}-01-04`), 3);
  const week =
    Math.round(
      (Date.parse(`${thursday}T00:00:00Z`) -
        Date.parse(`${firstThursday}T00:00:00Z`)) /
        (7 * 86_400_000),
    ) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** "7:30" */
function clock(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Merges touching or overlapping entries into intervals, in order. */
function intervalsOf(entries: Pick<TimeEntry, "startTime" | "endTime">[]) {
  const sorted = entries
    .filter((entry) => entry.endTime)
    .map((entry) => ({
      start: toMinutes(entry.startTime),
      end: toMinutes(entry.endTime ?? "00:00"),
    }))
    .filter((interval) => interval.end > interval.start)
    .sort((left, right) => left.start - right.start);
  const merged: { start: number; end: number }[] = [];
  for (const interval of sorted) {
    const last = merged.at(-1);
    if (last && interval.start <= last.end)
      last.end = Math.max(last.end, interval.end);
    else merged.push({ ...interval });
  }
  return merged;
}

const toClockText = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The break a day of `worked` minutes needs under the rules. */
export function requiredBreak(rules: WorkRules, worked: number): number {
  return (
    rules.breaks.find((rule) => worked > rule.afterMinutes)?.breakMinutes ?? 0
  );
}

function dayIssues(
  rules: WorkRules,
  date: string,
  worked: number,
  breaks: number,
  span: number,
  rest: number | null,
): WorkIssue[] {
  const issues: WorkIssue[] = [];
  const needed = requiredBreak(rules, worked);
  if (breaks < needed)
    issues.push({
      kind: "break",
      date,
      message: `${clock(worked)} h worked with ${breaks} min break; at least ${needed} min required.`,
      reference: rules.breakRef,
    });
  if (
    rules.minRestMinutes !== null &&
    rest !== null &&
    rest < rules.minRestMinutes
  )
    issues.push({
      kind: "rest",
      date,
      message: `Only ${clock(rest)} h rest since the previous working day; at least ${clock(rules.minRestMinutes)} h required.`,
      reference: rules.restRef,
    });
  if (rules.maxDailyMinutes !== null && worked > rules.maxDailyMinutes)
    issues.push({
      kind: "daily",
      date,
      message: `${clock(worked)} h worked; at most ${clock(rules.maxDailyMinutes)} h a day.`,
      reference: rules.dailyRef,
    });
  if (rules.maxSpanMinutes !== null && span > rules.maxSpanMinutes)
    issues.push({
      kind: "span",
      date,
      message: `The working day spans ${clock(span)} h including breaks; at most ${clock(rules.maxSpanMinutes)} h.`,
      reference: rules.spanRef,
    });
  return issues;
}

function absencesOn(
  member: ReportMember,
  absences: Absence[],
  date: string,
): WorkAbsence[] {
  return absences
    .filter(
      (absence) =>
        absence.memberId === member.id &&
        isEffective(absence) &&
        absence.startDate <= date &&
        absence.endDate >= date,
    )
    .map((absence) => ({
      type: absence.type,
      label: absenceTypeLabel(absence.type),
      hours:
        absence.startTime && absence.endTime
          ? `${absence.startTime}–${absence.endTime}`
          : null,
      pending: absence.status === "pending",
      days: absenceDaysOn(absence, member, date),
    }));
}

/** Time worked, breaks and the first and last minute of one day's intervals. */
function dayMetrics(merged: { start: number; end: number }[]) {
  const breaks: WorkInterval[] = [];
  for (let i = 1; i < merged.length; i++) {
    const gapStart = merged[i - 1]?.end ?? 0;
    const gapEnd = merged[i]?.start ?? 0;
    if (gapEnd - gapStart >= MIN_BREAK_MINUTES)
      breaks.push({ start: toClockText(gapStart), end: toClockText(gapEnd) });
  }
  return {
    worked: merged.reduce(
      (total, interval) => total + interval.end - interval.start,
      0,
    ),
    breaks,
    breakMinutes: breaks.reduce(
      (total, gap) => total + toMinutes(gap.end) - toMinutes(gap.start),
      0,
    ),
    start: merged[0]?.start ?? null,
    end: merged.at(-1)?.end ?? null,
  };
}

/** The shift that ended last: what a shift continuing past midnight adds to. */
interface Shift {
  worked: number;
  breakMinutes: number;
  /** Minutes from the start of the day it ended on; negative for earlier days. */
  start: number;
  end: number;
  /** The days it covers in the report, to take back their per-day notes. */
  days: WorkDay[];
}

const shiftKinds: ReadonlySet<WorkIssueKind> = new Set([
  "break",
  "daily",
  "span",
]);

/**
 * One person's report over `from`–`to` (inclusive). `entries` may reach into
 * the weeks around the period: the day before `from` measures the rest before
 * the first day, and whole weeks are checked against the weekly maximum.
 * Days after `today` have no target yet. Running entries are left out.
 */
export function memberWorkReport(
  member: ReportMember,
  absences: Absence[],
  entries: TimeEntry[],
  from: string,
  to: string,
  ruleSet: WorkRuleSet,
  names: BookingNames = { projects: new Map(), tasks: new Map() },
  today?: string,
): MemberWorkReport {
  const rules = workRules[ruleSet];
  const own = entries.filter(
    (entry) => entry.memberId === member.id && entry.endTime,
  );
  const byDate = new Map<string, TimeEntry[]>();
  for (const entry of own) {
    const list = byDate.get(entry.date) ?? [];
    list.push(entry);
    byDate.set(entry.date, list);
  }

  // The day before `from` ends the shift the first day may continue.
  const before = dayMetrics(
    intervalsOf(byDate.get(addDaysISO(from, -1)) ?? []),
  );
  let shift: Shift | null =
    before.start === null || before.end === null
      ? null
      : {
          worked: before.worked,
          breakMinutes: before.breakMinutes,
          start: before.start,
          end: before.end,
          days: [],
        };
  let daysSincePrevious = 1;

  const days: WorkDay[] = [];
  for (let date = from; date <= to; date = addDaysISO(date, 1)) {
    const merged = intervalsOf(byDate.get(date) ?? []);
    const metrics = dayMetrics(merged);
    const future = today !== undefined && date > today;
    const target = future ? null : targetMinutes(member, absences, date);
    const day: WorkDay = {
      date,
      weekday: getWeekdayIndex(date),
      intervals: merged.map((interval) => ({
        start: toClockText(interval.start),
        end: toClockText(interval.end),
      })),
      start: metrics.start === null ? null : toClockText(metrics.start),
      end: metrics.end === null ? null : toClockText(metrics.end),
      workedMinutes: metrics.worked,
      breaks: metrics.breaks,
      breakMinutes: metrics.breakMinutes,
      targetMinutes: target,
      balanceMinutes: target === null ? null : metrics.worked - target,
      absences: absencesOn(member, absences, date),
      restMinutes: null,
      issues: [],
    };
    days.push(day);
    if (metrics.start === null || metrics.end === null) {
      daysSincePrevious += 1;
      continue;
    }
    // Work that runs on past midnight is one shift with the day before: its
    // breaks, length and span are checked together, on the day it ends.
    const continues =
      shift !== null &&
      daysSincePrevious === 1 &&
      shift.end === 24 * 60 &&
      metrics.start === 0;
    if (shift && continues) {
      for (const earlier of shift.days)
        earlier.issues = earlier.issues.filter(
          (issue) => !shiftKinds.has(issue.kind),
        );
      shift = {
        worked: shift.worked + metrics.worked,
        breakMinutes: shift.breakMinutes + metrics.breakMinutes,
        start: shift.start - 24 * 60,
        end: metrics.end,
        days: [...shift.days, day],
      };
    } else {
      if (shift)
        day.restMinutes =
          daysSincePrevious * 24 * 60 - shift.end + metrics.start;
      shift = {
        worked: metrics.worked,
        breakMinutes: metrics.breakMinutes,
        start: metrics.start,
        end: metrics.end,
        days: [day],
      };
    }
    day.issues = dayIssues(
      rules,
      date,
      shift.worked,
      shift.breakMinutes,
      shift.end - shift.start,
      day.restMinutes,
    );
    daysSincePrevious = 1;
  }

  const weeks: WorkWeek[] = [];
  for (const day of days) {
    const week = isoWeek(day.date);
    let current = weeks.at(-1);
    if (current?.week !== week) {
      current = {
        week,
        from: day.date,
        to: day.date,
        workedMinutes: 0,
        targetMinutes: null,
        balanceMinutes: null,
      };
      weeks.push(current);
    }
    current.to = day.date;
    current.workedMinutes += day.workedMinutes;
    if (day.targetMinutes !== null)
      current.targetMinutes = (current.targetMinutes ?? 0) + day.targetMinutes;
    if (day.balanceMinutes !== null)
      current.balanceMinutes =
        (current.balanceMinutes ?? 0) + day.balanceMinutes;
  }
  // The weekly maximum applies to whole weeks, also where the period cuts one.
  const fullWeeks = new Map<string, number>();
  for (const entry of own) {
    const week = isoWeek(entry.date);
    fullWeeks.set(week, (fullWeeks.get(week) ?? 0) + entryMinutes(entry));
  }
  const weekIssues: WorkIssue[] = [];
  for (const week of weeks) {
    const fullWeek = Math.max(
      week.workedMinutes,
      fullWeeks.get(week.week) ?? 0,
    );
    if (rules.maxWeeklyMinutes !== null && fullWeek > rules.maxWeeklyMinutes)
      weekIssues.push({
        kind: "weekly",
        date: getMondayISO(week.from),
        message: `${clock(fullWeek)} h worked in week ${week.week}; at most ${clock(rules.maxWeeklyMinutes)} h.`,
        reference: rules.weeklyRef,
      });
  }

  const reported = own
    .filter((entry) => entry.date >= from && entry.date <= to)
    .sort(
      (left, right) =>
        left.date.localeCompare(right.date) ||
        left.startTime.localeCompare(right.startTime),
    );
  const workEntries: WorkEntry[] = reported.map((entry) => {
    const project = entry.projectId
      ? names.projects.get(entry.projectId)
      : undefined;
    const task = entry.taskId ? names.tasks.get(entry.taskId) : undefined;
    return {
      id: entry.id,
      date: entry.date,
      start: entry.startTime,
      end: entry.endTime ?? "",
      minutes: entryMinutes(entry),
      comment: entry.comment,
      projectId: entry.projectId,
      project: project?.name ?? null,
      client: project?.client || null,
      taskId: entry.taskId,
      task: task?.name ?? null,
      issue: task?.issue ?? null,
    };
  });
  const projectTotals = new Map<string, WorkProjectTotal>();
  for (const entry of workEntries) {
    const key = entry.projectId ?? "";
    const total = projectTotals.get(key) ?? {
      projectId: entry.projectId,
      project: entry.project,
      client: entry.client,
      minutes: 0,
    };
    total.minutes += entry.minutes;
    projectTotals.set(key, total);
  }

  const worked = days.reduce((total, day) => total + day.workedMinutes, 0);
  const target =
    member.weeklyHours === null
      ? null
      : days.reduce((total, day) => total + (day.targetMinutes ?? 0), 0);
  // Only days up to today have a balance.
  const workedToDate = days
    .filter((day) => day.targetMinutes !== null)
    .reduce((total, day) => total + day.workedMinutes, 0);
  const issues = [...days.flatMap((day) => day.issues), ...weekIssues].sort(
    (left, right) => left.date.localeCompare(right.date),
  );
  return {
    memberId: member.id,
    name: member.name,
    email: member.email,
    weeklyHours: member.weeklyHours,
    days,
    weeks,
    entries: workEntries,
    projects: [...projectTotals.values()].sort(
      (left, right) => right.minutes - left.minutes,
    ),
    totals: {
      workedMinutes: worked,
      targetMinutes: target,
      balanceMinutes: target === null ? null : workedToDate - target,
      workedDays: days.filter((day) => day.workedMinutes > 0).length,
      absenceDays:
        Math.round(
          days.reduce(
            (total, day) =>
              total +
              Math.min(
                1,
                day.absences.reduce((sum, absence) => sum + absence.days, 0),
              ),
            0,
          ) * 100,
        ) / 100,
      breakMinutes: days.reduce((total, day) => total + day.breakMinutes, 0),
    },
    issues,
  };
}

/** The issue kinds as short labels. */
export const workIssueLabels: Record<WorkIssueKind, string> = {
  break: "Break too short",
  rest: "Rest too short",
  daily: "Day too long",
  span: "Day spans too long",
  weekly: "Week too long",
};
