import type { Absence, MaintenanceState, OrgRole } from "../../shared/types";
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

export function idFor(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

function findMember(state: MaintenanceState, id: string | null | undefined) {
  return id ? state.team.find((candidate) => candidate.id === id) : undefined;
}

/** The member's name, marked "(inactive)" if so; "Unassigned" for none. */
export function memberName(
  state: MaintenanceState,
  id: string | null | undefined,
): string {
  if (!id) return "Unassigned";
  const member = findMember(state, id);
  return member
    ? `${member.name}${member.active ? "" : " (inactive)"}`
    : "Unknown member";
}

/** Just the member's name, for records that always have an owner. */
export function plainName(
  state: MaintenanceState,
  id: string | null | undefined,
): string {
  return findMember(state, id)?.name ?? "Unknown member";
}

export function activeMembers(state: MaintenanceState) {
  return state.team.filter((person) => person.active);
}

export function longDate(date: string): string {
  return formatDate(date, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}
