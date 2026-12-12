import type {
  Absence,
  IssueProvider,
  MaintenanceState,
  OrgRole,
} from "../../shared/types";
import { formatDate } from "../components/ui";

export const weekdayNames = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export const weekdayShort = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
] as const;

export const roleLabels: Record<OrgRole, string> = {
  owner: "Owner",
  admin: "Administrator",
  member: "Team member",
};

export function dateRange(start: string, end: string): string {
  return `${formatDate(start, { month: "short", day: "numeric" })} – ${formatDate(end, { month: "short", day: "numeric", year: "numeric" })}`;
}

/** "08:00–12:00" for a partial-day absence, otherwise null. */
export function absenceHours(absence: Absence): string | null {
  return absence.startTime && absence.endTime
    ? `${absence.startTime}–${absence.endTime}`
    : null;
}

export function formatMoney(cents: number, currency: string): string {
  return new Intl.NumberFormat("de-CH", {
    style: "currency",
    currency,
  }).format(cents / 100);
}

/** Up to two decimals, without trailing zeros. */
export function formatAmount(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** An empty input means "not set"; otherwise a number. */
export function readAmount(data: FormData, name: string): number | null {
  const value = String(data.get(name) ?? "").trim();
  return value === "" ? null : Number(value);
}

export const providerLabels: Record<IssueProvider, string> = {
  github: "GitHub",
  jira: "Jira",
};

export function idFor(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function memberName(
  state: MaintenanceState,
  id: string | null | undefined,
): string {
  if (!id) return "Unassigned";
  const member = state.team.find((candidate) => candidate.id === id);
  return member
    ? `${member.name}${member.active ? "" : " (inactive)"}`
    : "Unknown member";
}

export function activeMembers(state: MaintenanceState) {
  return state.team.filter((person) => person.active);
}

export function addMonthsISO(month: string, months: number): string {
  const [year, monthIndex] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthIndex - 1 + months, 1))
    .toISOString()
    .slice(0, 10);
}

export function longDate(date: string): string {
  return formatDate(date, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}
