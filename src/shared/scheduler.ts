import { isEffective } from "./absence-review";
import { absentAt, isWorkingAt } from "./availability";
import {
  addDaysISO,
  getMondayISO,
  getWeekdayIndex,
  weeksBetween,
} from "./dates";
import type {
  AbsenceType,
  AssignmentPolicy,
  MaintenanceState,
  PlannedOccurrence,
  Weekday,
} from "./types";

export { addDaysISO, getMondayISO, getWeekdayIndex };

type Unavailability =
  | { kind: "inactive" }
  | { kind: "absence"; absenceType: AbsenceType }
  | { kind: "non-working" };

type Member = MaintenanceState["team"][number];
type Absence = MaintenanceState["absences"][number];

/**
 * Lookups shared by one planning run. Availability only depends on the member,
 * the date and the task time, so each combination is worked out once; this
 * keeps planning roughly linear in the plan size instead of multiplying it by
 * the team and absence counts.
 */
interface PlanContext {
  members: Map<string, Member>;
  /** Absences by member and day, limited to the planned days. */
  absencesByDay: Map<string, Absence[]>;
  cache: Map<string, Unavailability | null>;
}

const dayKey = (memberId: string, date: string) => `${memberId}\u0000${date}`;

function planContext(
  state: MaintenanceState,
  firstDay: string,
  lastDay: string,
): PlanContext {
  const absencesByDay = new Map<string, Absence[]>();
  for (const absence of state.absences) {
    if (!isEffective(absence)) continue;
    if (absence.endDate < firstDay || absence.startDate > lastDay) continue;
    let date = absence.startDate > firstDay ? absence.startDate : firstDay;
    const end = absence.endDate < lastDay ? absence.endDate : lastDay;
    for (; date <= end; date = addDaysISO(date, 1)) {
      const key = dayKey(absence.memberId, date);
      const list = absencesByDay.get(key);
      if (list) list.push(absence);
      else absencesByDay.set(key, [absence]);
    }
  }
  return {
    members: new Map(state.team.map((member) => [member.id, member])),
    absencesByDay,
    cache: new Map(),
  };
}

/** Why a member cannot take an occurrence, or null when they can. */
function unavailability(
  context: PlanContext,
  memberId: string,
  date: string,
  time: string | null,
): Unavailability | null {
  const key = `${dayKey(memberId, date)}\u0000${time ?? ""}`;
  const cached = context.cache.get(key);
  if (cached !== undefined) return cached;
  const result = computeUnavailability(context, memberId, date, time);
  context.cache.set(key, result);
  return result;
}

function computeUnavailability(
  context: PlanContext,
  memberId: string,
  date: string,
  time: string | null,
): Unavailability | null {
  const member = context.members.get(memberId);
  if (!member?.active) return { kind: "inactive" };
  const absence = context.absencesByDay
    .get(dayKey(memberId, date))
    ?.find((candidate) => absentAt(candidate, member.schedule, date, time));
  if (absence) return { kind: "absence", absenceType: absence.type };
  if (!isWorkingAt(member.schedule, date, time)) return { kind: "non-working" };
  return null;
}

function getPolicy(
  state: MaintenanceState,
  taskId: string,
  groupId: string | null,
): AssignmentPolicy | null {
  if (groupId) {
    return state.groups.find((group) => group.id === groupId)?.policy ?? null;
  }
  return state.tasks.find((task) => task.id === taskId)?.policy ?? null;
}

function occurrenceOrdinal(
  taskWeekIndex: number,
  intervalWeeks: number,
  task: MaintenanceState["tasks"][number],
  weekday: Weekday,
): number {
  const weekdays = [...task.weekdays].sort((left, right) => left - right);
  const activeWeeksBefore = Math.ceil(taskWeekIndex / intervalWeeks);
  const firstWeekDay = getWeekdayIndex(task.startDate);
  const firstWeekOccurrences = weekdays.filter(
    (day) => day >= firstWeekDay,
  ).length;
  const previousWeeksOccurrences =
    activeWeeksBefore === 0
      ? 0
      : firstWeekOccurrences + (activeWeeksBefore - 1) * weekdays.length;
  const earlierDaysThisWeek = weekdays.filter(
    (day) => day < weekday && (taskWeekIndex !== 0 || day >= firstWeekDay),
  ).length;
  return previousWeeksOccurrences + earlierDaysThisWeek;
}

function chooseAvailableMember(
  context: PlanContext,
  roster: string[],
  startingIndex: number,
  date: string,
  time: string | null,
): string | null {
  for (let offset = 0; offset < roster.length; offset += 1) {
    const memberId = roster[(startingIndex + offset) % roster.length];
    if (!unavailability(context, memberId, date, time)) return memberId;
  }
  return null;
}

/** Whether a task is scheduled on `date` (ignoring who would take it). */
export function taskOccursOn(
  task: MaintenanceState["tasks"][number],
  date: string,
): boolean {
  if (task.intervalWeeks < 1 || date < task.startDate) return false;
  if (!task.weekdays.includes(getWeekdayIndex(date))) return false;
  return weeksBetween(task.startDate, date) % task.intervalWeeks === 0;
}

export function buildPlan(
  state: MaintenanceState,
  startDate: string,
  weeks = 12,
): PlannedOccurrence[] {
  const startMonday = getMondayISO(startDate);
  const dayCount = Math.max(1, Math.min(weeks, 52)) * 7;
  const context = planContext(
    state,
    startMonday,
    addDaysISO(startMonday, dayCount - 1),
  );
  const occurrences: PlannedOccurrence[] = [];

  for (const task of state.tasks) {
    if (task.weekdays.length === 0 || task.intervalWeeks < 1) continue;
    const group = task.groupId
      ? state.groups.find((candidate) => candidate.id === task.groupId)
      : null;
    const policy = getPolicy(state, task.id, task.groupId);
    if (!policy) continue;

    const roster = [...new Set(policy.memberIds)].filter(
      (memberId) => context.members.get(memberId)?.active,
    );
    if (roster.length === 0) continue;

    const selectedWeekdays = new Set<number>(task.weekdays);

    for (let offset = 0; offset < dayCount; offset += 1) {
      const date = addDaysISO(startMonday, offset);
      if (date < task.startDate || date < policy.anchorDate) continue;

      const weekday = getWeekdayIndex(date);
      if (!selectedWeekdays.has(weekday)) continue;

      const taskWeekIndex = weeksBetween(task.startDate, date);
      if (taskWeekIndex < 0 || taskWeekIndex % task.intervalWeeks !== 0)
        continue;

      const policyWeekIndex = weeksBetween(policy.anchorDate, date);
      if (policyWeekIndex < 0) continue;

      const rotationIndex =
        policy.mode === "fixed"
          ? 0
          : policy.rotationCycle === "week"
            ? policyWeekIndex % roster.length
            : occurrenceOrdinal(
                taskWeekIndex,
                task.intervalWeeks,
                task,
                weekday,
              ) % roster.length;
      const plannedIndex = rotationIndex % roster.length;
      const plannedMemberId = roster[plannedIndex];
      const id = `${task.id}:${date}`;
      const record = state.occurrences[id];
      // Overrides pointing at removed or inactive people fall back to the plan.
      const overrideId =
        record?.assigneeOverrideId &&
        context.members.get(record.assigneeOverrideId)?.active
          ? record.assigneeOverrideId
          : null;
      const intendedMemberId = overrideId ?? plannedMemberId;
      const intendedBlock = unavailability(
        context,
        intendedMemberId,
        date,
        task.time,
      );
      let assignedMemberId: string | null;
      let assignmentSource: PlannedOccurrence["assignmentSource"];

      if (overrideId && intendedBlock?.kind !== "absence") {
        // An explicit assignment wins over working hours, but not over absences.
        assignedMemberId = overrideId;
        assignmentSource = intendedBlock ? "non-working" : "manual";
      } else {
        const overrideIndex = overrideId ? roster.indexOf(overrideId) : -1;
        assignedMemberId = chooseAvailableMember(
          context,
          roster,
          overrideIndex >= 0 ? overrideIndex : plannedIndex,
          date,
          task.time,
        );
        assignmentSource = !assignedMemberId
          ? "uncovered"
          : !intendedBlock
            ? "planned"
            : intendedBlock.kind === "non-working"
              ? "non-working"
              : "absence";
      }

      occurrences.push({
        id,
        taskId: task.id,
        taskTitle: task.title,
        taskDescription: task.description,
        groupId: task.groupId,
        groupName: group?.name ?? null,
        date,
        plannedMemberId,
        assignedMemberId,
        unavailableMemberId: intendedBlock ? intendedMemberId : null,
        absenceType:
          intendedBlock?.kind === "absence" ? intendedBlock.absenceType : null,
        assignmentSource,
        completed: record?.completed ?? false,
      });
    }
  }

  return occurrences.sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      left.taskTitle.localeCompare(right.taskTitle),
  );
}
