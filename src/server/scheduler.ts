import { isEffective } from "../shared/absence-review";
import { absentAt, isWorkingAt } from "../shared/availability";
import {
  addDaysISO,
  getMondayISO,
  getWeekdayIndex,
  weeksBetween,
} from "../shared/dates";
import { withPublicHolidays } from "../shared/holidays";
import { occurrenceId } from "../shared/occurrences";
import type {
  AbsenceType,
  MaintenanceState,
  PlannedOccurrence,
  Weekday,
} from "../shared/types";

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
  // Try everyone once, in roster order starting at `startingIndex`.
  const start = startingIndex % roster.length;
  const rotated = [...roster.slice(start), ...roster.slice(0, start)];
  return (
    rotated.find(
      (memberId) => !unavailability(context, memberId, date, time),
    ) ?? null
  );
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
  plan: MaintenanceState,
  startDate: string,
  weeks = 12,
): PlannedOccurrence[] {
  const state = withPublicHolidays(plan);
  const startMonday = getMondayISO(startDate);
  const dayCount = Math.max(1, Math.min(weeks, 52)) * 7;
  const context = planContext(
    state,
    startMonday,
    addDaysISO(startMonday, dayCount - 1),
  );
  const occurrences: PlannedOccurrence[] = [];
  const groups = new Map(state.groups.map((group) => [group.id, group]));
  const days = Array.from({ length: dayCount }, (_, offset) => {
    const date = addDaysISO(startMonday, offset);
    return {
      date,
      weekday: getWeekdayIndex(date),
      week: Math.floor(offset / 7),
    };
  });

  for (const task of state.tasks) {
    if (task.weekdays.length === 0 || task.intervalWeeks < 1) continue;
    const group = task.groupId ? groups.get(task.groupId) : null;
    const policy = task.groupId ? group?.policy : task.policy;
    if (!policy) continue;

    const roster = [...new Set(policy.memberIds)].filter(
      (memberId) => context.members.get(memberId)?.active,
    );
    if (roster.length === 0) continue;

    const selectedWeekdays = new Set<number>(task.weekdays);

    const taskStartWeek = weeksBetween(task.startDate, startMonday);
    const policyStartWeek = weeksBetween(policy.anchorDate, startMonday);
    for (const { date, weekday, week } of days) {
      if (date < task.startDate || date < policy.anchorDate) continue;

      if (!selectedWeekdays.has(weekday)) continue;

      const taskWeekIndex = taskStartWeek + week;
      if (taskWeekIndex < 0 || taskWeekIndex % task.intervalWeeks !== 0)
        continue;

      const policyWeekIndex = policyStartWeek + week;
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
      // The roster isn't empty and the index is taken modulo its length.
      if (plannedMemberId === undefined)
        throw new Error("The rotation index is outside the roster.");
      const id = occurrenceId(task.id, date);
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
