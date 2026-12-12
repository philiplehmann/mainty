import { isoDatePattern } from "./formats";
import type { Weekday } from "./types";

export const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

function utcDate(value: string): Date {
  const [year = 0, month = 1, day = 1] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

/** The UTC calendar day of `date` as YYYY-MM-DD. */
export function toISODate(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * The local calendar day of `date` as YYYY-MM-DD: the browser's day on the
 * client, the server's on the server.
 */
export function localDateISO(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The local time of `date` as HH:MM. */
export function localTimeHHMM(date: Date = new Date()): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** "HH:MM:SS" (as Postgres returns times) to "HH:MM". */
export function toClock(time: string): string {
  return time.slice(0, 5);
}

/** YYYY-MM-DD to YYYYMMDD, as iCal and DATEV write dates. */
export function compactISODate(value: string): string {
  return value.replaceAll("-", "");
}

/** The first day (YYYY-MM-01) of the month `months` after the YYYY-MM month. */
export function addMonthsISO(month: string, months: number): string {
  const [year = 0, index = 1] = month.split("-").map(Number);
  return toISODate(new Date(Date.UTC(year, index - 1 + months, 1)));
}

/** The last day (YYYY-MM-DD) of the YYYY-MM month. */
export function lastDayOfMonthISO(month: string): string {
  const [year = 0, index = 1] = month.split("-").map(Number);
  return toISODate(new Date(Date.UTC(year, index, 0)));
}

/** The first and last day of the month that contains the date (or YYYY-MM). */
export function monthBounds(date: string): { from: string; to: string } {
  const month = date.slice(0, 7);
  return { from: `${month}-01`, to: lastDayOfMonthISO(month) };
}

/** The first and last day of the year that contains the date. */
export function yearBounds(date: string): { from: string; to: string } {
  const year = date.slice(0, 4);
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

export function isValidISODate(value: string): boolean {
  if (!isoDatePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

export function addDaysISO(value: string, days: number): string {
  const date = utcDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return toISODate(date);
}

export function getMondayISO(value: string | Date): string {
  const date =
    typeof value === "string"
      ? utcDate(value)
      : new Date(
          Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()),
        );
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceMonday);
  return toISODate(date);
}

export function getWeekdayIndex(date: string): Weekday {
  return ((utcDate(date).getUTCDay() + 6) % 7) as Weekday;
}

/** Whole weeks between the Mondays of two dates (negative when `to` is earlier). */
export function weeksBetween(from: string, to: string): number {
  return Math.floor(
    (utcDate(getMondayISO(to)).getTime() -
      utcDate(getMondayISO(from)).getTime()) /
      WEEK_MS,
  );
}

/** Calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetweenISO(from: string, to: string): number {
  return Math.round((utcDate(to).getTime() - utcDate(from).getTime()) / DAY_MS);
}
