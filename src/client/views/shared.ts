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
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
  };
}

export function nameOf(state: MaintenanceState, id: string | null): string {
  return (
    state.team.find((member) => member.id === id)?.name ?? "Unknown member"
  );
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}
