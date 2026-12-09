import { addDaysISO } from "../shared/dates";
import {
  entryMinutes,
  summarizeTime,
  type TimeBalances,
} from "../shared/timesheet";
import type { MaintenanceState, TimeEntry } from "../shared/types";

type Member = MaintenanceState["team"][number];
function lastDayOfMonth(month: string): string {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
}

/**
 * Balances count from the first tracked day of the year through yesterday, so
 * days before someone started tracking and today's unfinished work don't count.
 */
export function balancesFor(
  member: Member,
  state: MaintenanceState,
  entries: TimeEntry[],
  month: string,
  today: string,
): TimeBalances {
  const own = entries.filter((entry) => entry.memberId === member.id);
  const year = month.slice(0, 4);
  const monthStart = `${month}-01`;
  const monthEnd = lastDayOfMonth(month);
  const monthWorked = own
    .filter((entry) => entry.date >= monthStart && entry.date <= monthEnd)
    .reduce((total, entry) => total + entryMinutes(entry), 0);
  const trackingSince = own.length
    ? own.map((entry) => entry.date).sort()[0]
    : null;
  const yesterday = addDaysISO(today, -1);
  if (!trackingSince)
    return {
      monthWorked,
      monthTarget: null,
      monthBalance: null,
      yearBalance: null,
      trackingSince,
    };
  const clip = (from: string, to: string) => {
    const start = from > trackingSince ? from : trackingSince;
    const end = to < yesterday ? to : yesterday;
    return summarizeTime(member, state.absences, entries, start, end);
  };
  const monthSummary = clip(monthStart, monthEnd);
  const yearSummary = clip(`${year}-01-01`, `${year}-12-31`);
  return {
    monthWorked,
    monthTarget: monthSummary.targetMinutes,
    monthBalance: monthSummary.balanceMinutes,
    yearBalance: yearSummary.balanceMinutes,
    trackingSince,
  };
}
