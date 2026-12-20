import { isEffective } from "./absence-review";
import {
  addDaysISO,
  getMondayISO,
  getWeekdayIndex,
  isValidISODate,
  weeksBetween,
} from "./dates";
import type {
  Absence,
  AbsenceType,
  MaintenanceState,
  Weekday,
  WorkException,
  WorkRule,
  WorkSchedule,
} from "./types";

export const absenceTypes: { value: AbsenceType; label: string }[] = [
  { value: "vacation", label: "Holiday" },
  { value: "sick", label: "Sick" },
  { value: "accident", label: "Accident" },
  { value: "military", label: "Military / civil service" },
  { value: "training", label: "Training" },
  { value: "parental", label: "Parental leave" },
  { value: "compensation", label: "Time off in lieu" },
  { value: "other", label: "Other" },
];

export function absenceTypeLabel(type: AbsenceType): string {
  return absenceTypes.find((option) => option.value === type)?.label ?? type;
}

/** Monday–Friday, all day, from the given date onward. */
export function weeklySchedule(
  weekdays: Weekday[] = [0, 1, 2, 3, 4],
  startDate = "2000-01-03",
): WorkSchedule {
  return {
    rules: [
      {
        id: "weekly",
        weekdays: [...weekdays].sort((left, right) => left - right),
        startTime: null,
        endTime: null,
        intervalWeeks: 1,
        startDate,
        endDate: null,
      },
    ],
    exceptions: [],
  };
}

export interface TimeWindow {
  start: string;
  end: string;
}

function windowOf(entry: {
  startTime: string | null;
  endTime: string | null;
}): TimeWindow {
  return entry.startTime && entry.endTime
    ? { start: entry.startTime, end: entry.endTime }
    : { start: "00:00", end: "24:00" };
}

export function ruleAppliesOn(rule: WorkRule, date: string): boolean {
  if (date < rule.startDate || (rule.endDate && date > rule.endDate))
    return false;
  if (!rule.weekdays.includes(getWeekdayIndex(date))) return false;
  return weeksBetween(rule.startDate, date) % rule.intervalWeeks === 0;
}

export function exceptionOn(
  schedule: WorkSchedule,
  date: string,
): WorkException | undefined {
  return schedule.exceptions.find((exception) => exception.date === date);
}

/** Working time windows on a date; an empty list means a day off. */
export function workingWindowsOn(
  schedule: WorkSchedule,
  date: string,
): TimeWindow[] {
  const exception = exceptionOn(schedule, date);
  if (exception) return exception.working ? [windowOf(exception)] : [];
  const windows = schedule.rules
    .filter((rule) => ruleAppliesOn(rule, date))
    .map(windowOf)
    .sort((left, right) => left.start.localeCompare(right.start));
  // Overlapping or touching patterns merge into one window.
  const merged: TimeWindow[] = [];
  for (const window of windows) {
    const previous = merged.at(-1);
    if (previous && window.start <= previous.end) {
      if (window.end > previous.end) previous.end = window.end;
    } else merged.push({ ...window });
  }
  return merged;
}

/** Without a time, any working window that day counts. */
export function isWorkingAt(
  schedule: WorkSchedule,
  date: string,
  time: string | null,
): boolean {
  const windows = workingWindowsOn(schedule, date);
  if (!time) return windows.length > 0;
  return windows.some((window) => window.start <= time && time < window.end);
}

export function absenceOn(
  absences: Absence[],
  memberId: string,
  date: string,
): Absence | undefined {
  return absences.find(
    (absence) =>
      isEffective(absence) &&
      absence.memberId === memberId &&
      absence.startDate <= date &&
      absence.endDate >= date,
  );
}

export function toMinutes(time: string): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function windowMinutes(windows: TimeWindow[]): number {
  return windows.reduce(
    (total, window) => total + toMinutes(window.end) - toMinutes(window.start),
    0,
  );
}

/** Minutes of `windows` that fall inside `[start, end)`. */
function overlapMinutes(
  windows: TimeWindow[],
  start: string,
  end: string,
): number {
  const from = toMinutes(start);
  const to = toMinutes(end);
  return windows.reduce(
    (total, window) =>
      total +
      Math.max(
        0,
        Math.min(to, toMinutes(window.end)) -
          Math.max(from, toMinutes(window.start)),
      ),
    0,
  );
}

/**
 * Whether an absence makes its member unavailable on `date`. Partial-day
 * absences block only their hours; without a task time they block the day
 * only when no working time is left.
 */
export function absentAt(
  absence: Absence,
  schedule: WorkSchedule,
  date: string,
  time: string | null,
): boolean {
  if (date < absence.startDate || date > absence.endDate) return false;
  if (!absence.startTime || !absence.endTime) return true;
  if (time) return absence.startTime <= time && time < absence.endTime;
  const windows = workingWindowsOn(schedule, date);
  return (
    windowMinutes(windows) -
      overlapMinutes(windows, absence.startTime, absence.endTime) <=
    0
  );
}

const DEFAULT_DAY_MINUTES = 8 * 60;

const withoutHolidays = new WeakMap<WorkSchedule, WorkSchedule>();

/**
 * The schedule the contract spreads the weekly hours over: public holidays
 * are paid days off, so they still count as working days here.
 */
function contractSchedule(schedule: WorkSchedule): WorkSchedule {
  if (!schedule.exceptions.some((exception) => exception.publicHoliday))
    return schedule;
  let contract = withoutHolidays.get(schedule);
  if (!contract) {
    contract = {
      ...schedule,
      exceptions: schedule.exceptions.filter(
        (exception) => !exception.publicHoliday,
      ),
    };
    withoutHolidays.set(schedule, contract);
  }
  return contract;
}

/**
 * The contract's share of a working day: the weekly hours spread over the
 * week's working days, public holidays included. Also the length of a
 * working day whose schedule has no hours ("All day").
 */
export function contractDayMinutes(
  member: { schedule: WorkSchedule; weeklyHours: number | null },
  date: string,
): number {
  if (!member.weeklyHours) return DEFAULT_DAY_MINUTES;
  const schedule = contractSchedule(member.schedule);
  const monday = getMondayISO(date);
  let workingDays = 0;
  for (let offset = 0; offset < 7; offset += 1)
    if (workingWindowsOn(schedule, addDaysISO(monday, offset)).length)
      workingDays += 1;
  return workingDays
    ? (member.weeklyHours * 60) / workingDays
    : DEFAULT_DAY_MINUTES;
}

/**
 * Working days an absence takes on one date: 0 on days off, 1 for a whole
 * working day, and the share of the day's working time for partial days.
 */
export function absenceDaysOn(
  absence: Absence,
  member: { schedule: WorkSchedule; weeklyHours: number | null },
  date: string,
): number {
  if (date < absence.startDate || date > absence.endDate) return 0;
  const windows = workingWindowsOn(member.schedule, date);
  if (!windows.length) return 0;
  if (!absence.startTime || !absence.endTime) return 1;
  const working = windowMinutes(windows);
  const dayMinutes =
    working >= 24 * 60 ? contractDayMinutes(member, date) : working;
  const off = overlapMinutes(windows, absence.startTime, absence.endTime);
  return Math.min(1, off / dayMinutes);
}

/** Holiday days a member takes in a calendar year, counting working days only. */
export function vacationDaysUsed(
  state: Pick<MaintenanceState, "team" | "absences">,
  memberId: string,
  year: number,
): number {
  const member = state.team.find((candidate) => candidate.id === memberId);
  if (!member) return 0;
  const first = `${year}-01-01`;
  const last = `${year}-12-31`;
  let total = 0;
  for (const absence of state.absences) {
    if (
      absence.memberId !== memberId ||
      absence.type !== "vacation" ||
      !isEffective(absence)
    )
      continue;
    const end = absence.endDate < last ? absence.endDate : last;
    for (
      let date = absence.startDate > first ? absence.startDate : first;
      date <= end;
      date = addDaysISO(date, 1)
    )
      total += absenceDaysOn(absence, member, date);
  }
  return Math.round(total * 100) / 100;
}

/**
 * Average weekly hours of the working patterns in effect on `date`, or null
 * when there are none or one of them has no hours ("All day").
 */
export function scheduledWeeklyHours(
  schedule: WorkSchedule,
  date: string,
): number | null {
  const rules = schedule.rules.filter(
    (rule) => rule.startDate <= date && (!rule.endDate || rule.endDate >= date),
  );
  if (!rules.length) return null;
  let minutes = 0;
  for (const rule of rules) {
    if (!rule.startTime || !rule.endTime) return null;
    minutes +=
      ((toMinutes(rule.endTime) - toMinutes(rule.startTime)) *
        rule.weekdays.length) /
      rule.intervalWeeks;
  }
  return Math.round((minutes / 60) * 100) / 100;
}

export function formatWindow(window: TimeWindow): string {
  return window.start === "00:00" && window.end === "24:00"
    ? "All day"
    : `${window.start}–${window.end}`;
}

export const weekdayShort = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
] as const;

function formatWeekdays(weekdays: Weekday[]): string {
  const sorted = [...weekdays].sort((left, right) => left - right);
  const consecutive = sorted.every(
    (day, index) => index === 0 || day === (sorted[index - 1] ?? 0) + 1,
  );
  const [first] = sorted;
  if (first !== undefined && sorted.length > 2 && consecutive)
    return `${weekdayShort[first]}–${weekdayShort[sorted.at(-1) ?? 0]}`;
  return sorted.map((day) => weekdayShort[day]).join(", ");
}

export function describeRule(rule: WorkRule): string {
  const parts = [formatWeekdays(rule.weekdays) || "No days"];
  if (rule.startTime && rule.endTime)
    parts.push(`${rule.startTime}–${rule.endTime}`);
  if (rule.intervalWeeks > 1) parts.push(`every ${rule.intervalWeeks} weeks`);
  return parts.join(" · ");
}

export function describeSchedule(schedule: WorkSchedule): string {
  const rules = schedule.rules.map(describeRule);
  const summary = rules.length ? rules.join(" + ") : "Calendar only";
  const changes = schedule.exceptions.length;
  return changes
    ? `${summary} · ${changes} calendar change${changes === 1 ? "" : "s"}`
    : summary;
}

const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function isValidTime(value: string): boolean {
  return timePattern.test(value);
}

export function validateWindow(
  entry: { startTime: string | null; endTime: string | null },
  label: string,
): string | null {
  if (entry.startTime === null && entry.endTime === null) return null;
  if (
    entry.startTime === null ||
    entry.endTime === null ||
    !isValidTime(entry.startTime) ||
    (entry.endTime !== "24:00" && !isValidTime(entry.endTime))
  ) {
    return `${label} needs both a start and end time (HH:MM), or neither for all day.`;
  }
  if (entry.startTime >= entry.endTime)
    return `${label} must end after it starts.`;
  return null;
}

export function validateWorkSchedule(
  schedule: WorkSchedule,
  owner: string,
): string | null {
  if (schedule.rules.length > 20)
    return `${owner} may have at most 20 working patterns.`;
  if (schedule.exceptions.length > 1000)
    return `${owner} has too many calendar changes.`;
  const ruleIds = new Set<string>();
  for (const [index, rule] of schedule.rules.entries()) {
    const label = `${owner}'s working pattern ${index + 1}`;
    if (!rule.id || rule.id.length > 120 || ruleIds.has(rule.id))
      return `${label} needs a unique ID.`;
    ruleIds.add(rule.id);
    if (
      rule.weekdays.length === 0 ||
      rule.weekdays.some(
        (day) => !Number.isInteger(day) || day < 0 || day > 6,
      ) ||
      new Set(rule.weekdays).size !== rule.weekdays.length
    ) {
      return `${label} needs at least one valid weekday.`;
    }
    if (
      !Number.isInteger(rule.intervalWeeks) ||
      rule.intervalWeeks < 1 ||
      rule.intervalWeeks > 52
    ) {
      return `${label} must repeat every 1–52 weeks.`;
    }
    if (!isValidISODate(rule.startDate))
      return `${label} has an invalid start date.`;
    if (
      rule.endDate !== null &&
      (!isValidISODate(rule.endDate) || rule.endDate < rule.startDate)
    ) {
      return `${label} must end on or after its start date.`;
    }
    const windowError = validateWindow(rule, label);
    if (windowError) return windowError;
  }
  const dates = new Set<string>();
  for (const exception of schedule.exceptions) {
    const label = `${owner}'s calendar entry on ${exception.date}`;
    if (!isValidISODate(exception.date) || dates.has(exception.date))
      return `${owner} has an invalid or duplicate calendar date.`;
    dates.add(exception.date);
    if (
      !exception.working &&
      (exception.startTime !== null || exception.endTime !== null)
    ) {
      return `${label} cannot have hours on a day off.`;
    }
    const windowError = validateWindow(exception, label);
    if (windowError) return windowError;
  }
  return null;
}
