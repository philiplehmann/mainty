import { localDateISO, localTimeHHMM } from "../../shared/dates";
import type { MaintenanceState, Viewer } from "../../shared/types";

export interface ViewProps {
  org: string;
  viewer: Viewer;
  state: MaintenanceState;
  /** The planner's "today" (YYYY-MM-DD). */
  today: string;
  notify: (message: string, error?: boolean) => void;
}

/** The browser's local date and minute, which is what the timer records. */
export function localNow(): { date: string; time: string } {
  const now = new Date();
  return { date: localDateISO(now), time: localTimeHHMM(now) };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}
