import {
  absenceDaysOn,
  scheduledWeeklyHours,
  vacationDaysUsed,
} from "../shared/availability";
import { addDaysISO } from "../shared/dates";
import { withPublicHolidays } from "../shared/holidays";
import type { MemberSummary } from "../shared/member-summary";
import type { MaintenanceState } from "../shared/types";

export function memberSummary(
  plan: MaintenanceState,
  memberId: string,
  today: string,
): MemberSummary | null {
  const state = withPublicHolidays(plan);
  const member = state.team.find((person) => person.id === memberId);
  if (!member) return null;
  const absenceDays: Record<string, number> = {};
  for (const absence of state.absences) {
    if (absence.memberId !== memberId) continue;
    let days = 0;
    for (
      let date = absence.startDate;
      date <= absence.endDate;
      date = addDaysISO(date, 1)
    )
      days += absenceDaysOn(absence, member, date);
    absenceDays[absence.id] = Math.round(days * 100) / 100;
  }
  return {
    usedVacationDays: vacationDaysUsed(
      state,
      memberId,
      Number(today.slice(0, 4)),
    ),
    scheduledWeeklyHours: scheduledWeeklyHours(member.schedule, today),
    absenceDays,
  };
}
