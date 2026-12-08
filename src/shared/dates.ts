import type { Weekday } from "./types";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

function utcDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function toISODate(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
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
