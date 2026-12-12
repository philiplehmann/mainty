import { isEffective } from "../shared/absence-review";
import { absenceTypeLabel } from "../shared/availability";
import { addDaysISO, daysBetweenISO } from "../shared/dates";
import { type Feature, featureValues } from "../shared/features";
import type { MaintenanceState } from "../shared/types";
import type { CalendarEvent } from "./ical";
import { buildPlan } from "./scheduler";

const PAST_DAYS = 28;
const FUTURE_WEEKS = 26;
const TASK_MINUTES = 30;
const UID_DOMAIN = "maintenance-planner";

function clockMinutes(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/** People whose absences `memberId` may see: themselves plus members of absence-sharing teams. */
export function visibleAbsenceMemberIds(
  state: MaintenanceState,
  memberId: string,
): Set<string> {
  const visible = new Set([memberId]);
  for (const team of state.teams) {
    if (!team.shareAbsences || !team.memberIds.includes(memberId)) continue;
    for (const id of team.memberIds) visible.add(id);
  }
  return visible;
}

/** Calendar events for one person's feed, around `today` (YYYY-MM-DD). */
export function buildFeedEvents(
  state: MaintenanceState,
  memberId: string,
  today: string,
  /** The member's features: tasks need the plan, absences their feature. */
  features: readonly Feature[] = featureValues,
): CalendarEvent[] {
  const windowStart = addDaysISO(today, -PAST_DAYS);
  const windowEnd = addDaysISO(today, FUTURE_WEEKS * 7);
  const names = new Map(state.team.map((member) => [member.id, member.name]));
  const events: CalendarEvent[] = [];

  // buildPlan starts on the Monday of windowStart; +1 week covers the partial first week.
  const weeks = Math.ceil((PAST_DAYS + FUTURE_WEEKS * 7) / 7) + 1;
  const plan = features.includes("planning")
    ? buildPlan(state, windowStart, weeks)
    : [];
  for (const occurrence of plan) {
    if (occurrence.assignedMemberId !== memberId) continue;
    if (occurrence.date < windowStart || occurrence.date > windowEnd) continue;
    const task = state.tasks.find((item) => item.id === occurrence.taskId);
    const summary = `${occurrence.completed ? "✓ " : ""}${occurrence.taskTitle}`;
    const description = [
      occurrence.taskDescription,
      occurrence.groupName ? `Group: ${occurrence.groupName}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    const uid = `occurrence-${occurrence.id}@${UID_DOMAIN}`;
    events.push(
      task?.time
        ? {
            uid,
            summary,
            description,
            date: occurrence.date,
            time: task.time,
            durationMinutes: TASK_MINUTES,
          }
        : {
            uid,
            summary,
            description,
            startDate: occurrence.date,
            endDate: occurrence.date,
          },
    );
  }

  // Teams share absences; without teams only one's own are in the feed.
  const visible = !features.includes("absences")
    ? new Set<string>()
    : features.includes("teams")
      ? visibleAbsenceMemberIds(state, memberId)
      : new Set([memberId]);
  for (const absence of state.absences) {
    if (!visible.has(absence.memberId) || !isEffective(absence)) continue;
    if (absence.endDate < windowStart || absence.startDate > windowEnd)
      continue;
    const own = absence.memberId === memberId;
    const name = names.get(absence.memberId) ?? "Someone";
    const pending = absence.status === "pending" ? " (pending approval)" : "";
    const details = {
      uid: `absence-${absence.id}@${UID_DOMAIN}`,
      summary: own
        ? `${absenceTypeLabel(absence.type)}${pending}`
        : `${name} – ${absenceTypeLabel(absence.type)}${pending}`,
      // Notes can be personal (e.g. sick leave); only the owner sees them.
      description: own ? absence.note : undefined,
    };
    events.push(
      absence.startTime && absence.endTime
        ? {
            ...details,
            date: absence.startDate,
            time: absence.startTime,
            durationMinutes:
              clockMinutes(absence.endTime) - clockMinutes(absence.startTime),
            // The same hours repeat on every date in the range.
            dailyCount: daysBetweenISO(absence.startDate, absence.endDate) + 1,
          }
        : {
            ...details,
            startDate: absence.startDate,
            endDate: absence.endDate,
          },
    );
  }

  return events;
}
