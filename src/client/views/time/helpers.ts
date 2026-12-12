import { addMonthsISO } from "../../../shared/dates";
import type { MaintenanceState, TimeEntry } from "../../../shared/types";

export type Member = MaintenanceState["team"][number];

/**
 * Runs a save with the page's busy flag. A notice from the server (e.g. about
 * a stopped timer) replaces `message`. Resolves to whether it worked.
 */
export type Act = (
  run: () => Promise<unknown>,
  message: string | null,
  onError?: (message: string) => void,
) => Promise<boolean>;

/** The YYYY-MM month `delta` months before or after `month`. */
export const shiftMonth = (month: string, delta: number) =>
  addMonthsISO(month, delta).slice(0, 7);

/** Minutes since a running entry started, across midnight if needed. */
export function runningMinutes(entry: TimeEntry, now: Date): number {
  const started = new Date(`${entry.date}T${entry.startTime}:00`);
  return Math.max(0, Math.floor((now.getTime() - started.getTime()) / 60_000));
}

/** A timer started before today or 12 hours ago needs its end reviewed. */
export function needsReview(
  running: TimeEntry,
  now: Date,
  today: string,
): boolean {
  return running.date !== today || runningMinutes(running, now) >= 12 * 60;
}
