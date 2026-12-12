import { isEffective } from "./absence-review";
import {
  absenceDaysOn,
  contractDayMinutes,
  toMinutes,
  workingWindowsOn,
} from "./availability";
import { addDaysISO } from "./dates";
import type { Absence, TimeEntry, WorkSchedule } from "./types";

interface ContractMember {
  id: string;
  schedule: WorkSchedule;
  weeklyHours: number | null;
}

/** Minutes of a finished entry; running entries count up to `now` ("HH:MM") if given. */
export function entryMinutes(
  entry: Pick<TimeEntry, "startTime" | "endTime">,
  now?: string,
): number {
  const end = entry.endTime ?? now;
  if (!end) return 0;
  return Math.max(0, toMinutes(end) - toMinutes(entry.startTime));
}

/**
 * Minutes someone is expected to work on a date: their weekly contract hours
 * spread over that week's working days, less the share covered by absences.
 * Null without contract hours.
 */
export function targetMinutes(
  member: ContractMember,
  absences: Absence[],
  date: string,
): number | null {
  if (member.weeklyHours === null) return null;
  if (!workingWindowsOn(member.schedule, date).length) return 0;
  const day = contractDayMinutes(member, date);
  const absent = absences
    .filter((absence) => absence.memberId === member.id && isEffective(absence))
    .reduce(
      (total, absence) => total + absenceDaysOn(absence, member, date),
      0,
    );
  return Math.round(day * Math.max(0, 1 - absent));
}

export interface TimeSummary {
  workedMinutes: number;
  /** Null when the member has no contract hours. */
  targetMinutes: number | null;
  /** Worked minus target; null without contract hours. */
  balanceMinutes: number | null;
}

/** Worked and expected time over `from`–`to` (inclusive). Running entries are left out. */
export function summarizeTime(
  member: ContractMember,
  absences: Absence[],
  entries: TimeEntry[],
  from: string,
  to: string,
): TimeSummary {
  let worked = 0;
  for (const entry of entries)
    if (
      entry.memberId === member.id &&
      entry.endTime &&
      entry.date >= from &&
      entry.date <= to
    )
      worked += entryMinutes(entry);
  if (member.weeklyHours === null || from > to)
    return {
      workedMinutes: worked,
      targetMinutes: null,
      balanceMinutes: null,
    };
  let target = 0;
  for (let date = from; date <= to; date = addDaysISO(date, 1))
    target += targetMinutes(member, absences, date) ?? 0;
  return {
    workedMinutes: worked,
    targetMinutes: target,
    balanceMinutes: worked - target,
  };
}

/** "7:30", "-0:45" */
export function formatMinutes(minutes: number): string {
  const sign = minutes < 0 ? "-" : "";
  const absolute = Math.abs(Math.round(minutes));
  return `${sign}${Math.floor(absolute / 60)}:${String(absolute % 60).padStart(2, "0")}`;
}

/** Overlapping entries on the same date, ignoring `ignoreId`. Running entries run to midnight. */
export function overlappingEntry(
  entries: TimeEntry[],
  candidate: Pick<TimeEntry, "memberId" | "date" | "startTime" | "endTime">,
  ignoreId?: string,
): TimeEntry | undefined {
  const start = toMinutes(candidate.startTime);
  const end = toMinutes(candidate.endTime ?? "24:00");
  return entries.find(
    (entry) =>
      entry.id !== ignoreId &&
      entry.memberId === candidate.memberId &&
      entry.date === candidate.date &&
      toMinutes(entry.startTime) < end &&
      start < toMinutes(entry.endTime ?? "24:00"),
  );
}

export interface TimeBalances {
  monthWorked: number;
  monthTarget: number | null;
  monthBalance: number | null;
  yearBalance: number | null;
  trackingSince: string | null;
}
export interface TimeReport {
  entries: TimeEntry[];
  running: TimeEntry | null;
  todayWorked?: number;
  balances?: Record<string, TimeBalances>;
  targets?: Record<string, Record<string, number | null>>;
}
