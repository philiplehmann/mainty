import { and, eq, inArray, ne } from "drizzle-orm";
import { sameRequest } from "../../shared/absence-review";
import {
  absenceTypes,
  isValidTime,
  validateWindow,
  validateWorkSchedule,
} from "../../shared/availability";
import { addDaysISO, isValidISODate, toClock } from "../../shared/dates";
import { isEmail, normalizeEmail } from "../../shared/email";
import { STATE_LIMITS } from "../../shared/limits";
import { splitOccurrenceId } from "../../shared/occurrences";
import {
  type Actor,
  type AssignmentPolicy,
  absenceStatusValues,
  type HolidayCalendar,
  type MaintenanceState,
  type OccurrenceRecord,
  type Weekday,
  type WorkSchedule,
} from "../../shared/types";
import { diffStates, same } from "../audit-diff";
import { releaseFiles, removeObjects } from "../files";
import { recordAudit } from "./audit";
import { revokeFeeds } from "./calendar-tokens";
import { db, type Executor } from "./connection";
import {
  absences,
  expenses,
  holidayCalendars,
  occurrenceRecords,
  organizations,
  publicHolidays,
  taskGroupMembers,
  taskGroups,
  taskPolicyMembers,
  tasks,
  teamMembers,
  teamMemberships,
  teams,
  timeEntries,
  workExceptions,
  workRules,
} from "./schema";

/** Postgres returns "HH:MM:SS"; the app works with "HH:MM". */
function minutes(value: string | null): string | null {
  return value === null ? null : toClock(value);
}

/** Groups ordered roster rows by their owner (group or task) ID. */
function rosters(
  rows: { ownerId: string; memberId: string }[],
): Map<string, string[]> {
  const byOwner = new Map<string, string[]>();
  for (const row of rows) {
    const roster = byOwner.get(row.ownerId) ?? [];
    roster.push(row.memberId);
    byOwner.set(row.ownerId, roster);
  }
  return byOwner;
}

export class OrganizationNotFoundError extends Error {
  constructor() {
    super("Organization not found.");
  }
}

/** Loads one organization's plan. */
export async function loadState(
  orgId: string,
  executor: Executor = db,
): Promise<MaintenanceState> {
  // Keep database requests sequential; Bun's native SQL adapter has had issues with
  // multiple concurrent queries over the same connection pool.
  const [organization] = await executor
    .select({ revision: organizations.revision })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  if (!organization) throw new OrganizationNotFoundError();
  const orgMemberIds = executor
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(eq(teamMembers.organizationId, orgId));
  const orgTaskIds = executor
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.organizationId, orgId));
  const orgGroupIds = executor
    .select({ id: taskGroups.id })
    .from(taskGroups)
    .where(eq(taskGroups.organizationId, orgId));
  const orgTeamIds = executor
    .select({ id: teams.id })
    .from(teams)
    .where(eq(teams.organizationId, orgId));
  const memberRows = await executor
    .select()
    .from(teamMembers)
    .where(eq(teamMembers.organizationId, orgId))
    .orderBy(teamMembers.sortOrder, teamMembers.name);
  const groupRows = await executor
    .select()
    .from(taskGroups)
    .where(eq(taskGroups.organizationId, orgId))
    .orderBy(taskGroups.name);
  const taskRows = await executor
    .select()
    .from(tasks)
    .where(eq(tasks.organizationId, orgId))
    .orderBy(tasks.title);
  const absenceRows = await executor
    .select()
    .from(absences)
    .where(eq(absences.organizationId, orgId))
    .orderBy(absences.startDate, absences.endDate);
  const occurrenceRows = await executor
    .select()
    .from(occurrenceRecords)
    .where(inArray(occurrenceRecords.taskId, orgTaskIds));
  const groupRosters = rosters(
    await executor
      .select({
        ownerId: taskGroupMembers.groupId,
        memberId: taskGroupMembers.memberId,
      })
      .from(taskGroupMembers)
      .where(inArray(taskGroupMembers.groupId, orgGroupIds))
      .orderBy(taskGroupMembers.groupId, taskGroupMembers.position),
  );
  const taskRosters = rosters(
    await executor
      .select({
        ownerId: taskPolicyMembers.taskId,
        memberId: taskPolicyMembers.memberId,
      })
      .from(taskPolicyMembers)
      .where(inArray(taskPolicyMembers.taskId, orgTaskIds))
      .orderBy(taskPolicyMembers.taskId, taskPolicyMembers.position),
  );
  const teamRows = await executor
    .select()
    .from(teams)
    .where(eq(teams.organizationId, orgId))
    .orderBy(teams.name);
  const teamRosters = rosters(
    await executor
      .select({
        ownerId: teamMemberships.teamId,
        memberId: teamMemberships.memberId,
      })
      .from(teamMemberships)
      .where(inArray(teamMemberships.teamId, orgTeamIds))
      .orderBy(teamMemberships.teamId, teamMemberships.memberId),
  );
  const ruleRows = await executor
    .select()
    .from(workRules)
    .where(inArray(workRules.memberId, orgMemberIds))
    .orderBy(workRules.memberId, workRules.sortOrder);
  const exceptionRows = await executor
    .select()
    .from(workExceptions)
    .where(inArray(workExceptions.memberId, orgMemberIds))
    .orderBy(workExceptions.memberId, workExceptions.date);
  const calendarRows = await executor
    .select()
    .from(holidayCalendars)
    .where(eq(holidayCalendars.organizationId, orgId))
    .orderBy(holidayCalendars.name);
  const holidayRows = await executor
    .select()
    .from(publicHolidays)
    .where(
      inArray(
        publicHolidays.calendarId,
        executor
          .select({ id: holidayCalendars.id })
          .from(holidayCalendars)
          .where(eq(holidayCalendars.organizationId, orgId)),
      ),
    )
    .orderBy(publicHolidays.calendarId, publicHolidays.date);
  const calendars: HolidayCalendar[] = calendarRows.map((row) => ({
    id: row.id,
    name: row.name,
    source:
      row.provider && row.country
        ? { provider: row.provider, country: row.country, region: row.region }
        : null,
    holidays: [],
  }));
  const calendarById = new Map(
    calendars.map((calendar) => [calendar.id, calendar]),
  );
  for (const row of holidayRows)
    calendarById.get(row.calendarId)?.holidays.push({
      date: row.date,
      name: row.name,
      custom: row.custom,
    });

  const schedules = new Map<string, WorkSchedule>();
  const scheduleFor = (memberId: string) => {
    let schedule = schedules.get(memberId);
    if (!schedule) {
      schedule = { rules: [], exceptions: [] };
      schedules.set(memberId, schedule);
    }
    return schedule;
  };
  for (const row of ruleRows) {
    scheduleFor(row.memberId).rules.push({
      id: row.id,
      weekdays: row.weekdays as Weekday[],
      startTime: minutes(row.startTime),
      endTime: minutes(row.endTime),
      intervalWeeks: row.intervalWeeks,
      startDate: row.startDate,
      endDate: row.endDate,
    });
  }
  for (const row of exceptionRows) {
    scheduleFor(row.memberId).exceptions.push({
      date: row.date,
      working: row.working,
      startTime: minutes(row.startTime),
      endTime: minutes(row.endTime),
    });
  }

  const occurrences: Record<string, OccurrenceRecord> = {};
  for (const row of occurrenceRows) {
    occurrences[`${row.taskId}:${row.date}`] = {
      completed: row.completed,
      ...(row.assigneeOverrideId
        ? { assigneeOverrideId: row.assigneeOverrideId }
        : {}),
    };
  }

  return {
    schemaVersion: 1,
    revision: organization.revision,
    team: memberRows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      accountLinked: row.userId !== null,
      role: row.role,
      avatarFileId: row.avatarFileId,
      active: row.active,
      schedule: schedules.get(row.id) ?? { rules: [], exceptions: [] },
      weeklyHours: row.weeklyHours,
      vacationDays: row.vacationDays,
      holidayCalendarId: row.holidayCalendarId,
    })),
    groups: groupRows.map((row) => ({
      id: row.id,
      name: row.name,
      policy: {
        mode: row.policyMode,
        memberIds: groupRosters.get(row.id) ?? [],
        rotationCycle: row.rotationCycle,
        anchorDate: row.anchorDate,
      },
    })),
    tasks: taskRows.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      groupId: row.groupId,
      policy:
        row.policyMode && row.policyRotationCycle && row.policyAnchorDate
          ? {
              mode: row.policyMode,
              memberIds: taskRosters.get(row.id) ?? [],
              rotationCycle: row.policyRotationCycle,
              anchorDate: row.policyAnchorDate,
            }
          : null,
      weekdays: row.weekdays as Weekday[],
      intervalWeeks: row.intervalWeeks,
      startDate: row.startDate,
      time: minutes(row.time),
    })),
    teams: teamRows.map((row) => ({
      id: row.id,
      name: row.name,
      shareAbsences: row.shareAbsences,
      memberIds: teamRosters.get(row.id) ?? [],
    })),
    absences: absenceRows.map((row) => ({
      id: row.id,
      memberId: row.memberId,
      type: row.type,
      startDate: row.startDate,
      endDate: row.endDate,
      startTime: minutes(row.startTime),
      endTime: minutes(row.endTime),
      note: row.note,
      status: row.status,
      reviewedBy: row.reviewedBy,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
    })),
    occurrences,
    holidayCalendars: calendars,
  };
}

function validatePolicy(
  policy: AssignmentPolicy,
  memberIds: Set<string>,
  label: string,
): string | null {
  if (policy.mode !== "fixed" && policy.mode !== "rotation")
    return `${label} has an invalid assignment mode.`;
  if (
    policy.rotationCycle !== "week" &&
    policy.rotationCycle !== "occurrence"
  ) {
    return `${label} has an invalid rotation cycle.`;
  }
  if (!isValidISODate(policy.anchorDate))
    return `${label} has an invalid rotation start date.`;
  if (
    policy.memberIds.length === 0 ||
    new Set(policy.memberIds).size !== policy.memberIds.length
  ) {
    return `${label} must have at least one unique assigned person.`;
  }
  if (policy.memberIds.some((id) => !memberIds.has(id)))
    return `${label} includes a person who is not in the team.`;
  return null;
}

/**
 * The plan with surrounding spaces removed from names and other free text, so
 * a stray space is saved trimmed instead of being refused. IDs stay as sent.
 */
export function trimState(state: MaintenanceState): MaintenanceState {
  return {
    ...state,
    team: state.team.map((person) => ({
      ...person,
      name: person.name.trim(),
      // A blank email means none.
      email: person.email?.trim() || null,
    })),
    groups: state.groups.map((group) => ({
      ...group,
      name: group.name.trim(),
    })),
    tasks: state.tasks.map((task) => ({
      ...task,
      title: task.title.trim(),
      description: task.description.trim(),
    })),
    teams: state.teams.map((team) => ({ ...team, name: team.name.trim() })),
    absences: state.absences.map((absence) => ({
      ...absence,
      note: absence.note.trim(),
    })),
  };
}

/** Mirrors the database's trimmed-text checks; text is trimmed before. */
function isTrimmed(value: string, max: number, allowEmpty = false): boolean {
  return (
    value === value.trim() &&
    value.length <= max &&
    (allowEmpty || value.length > 0)
  );
}

/**
 * What is wrong with one absence on its own (dates, hours, reason, note), or
 * null. The note must already be trimmed (see `trimState`).
 */
export function absenceError(
  absence: Pick<
    MaintenanceState["absences"][number],
    "startDate" | "endDate" | "startTime" | "endTime" | "type" | "note"
  >,
): string | null {
  if (
    !isValidISODate(absence.startDate) ||
    !isValidISODate(absence.endDate) ||
    absence.endDate < absence.startDate
  ) {
    return "Absence dates are invalid or the end date is before the start date.";
  }
  const windowError = validateWindow(absence, "A partial-day absence");
  if (windowError) return windowError;
  if (!absenceTypes.some((option) => option.value === absence.type))
    return "An absence has an unknown reason.";
  if (!isTrimmed(absence.note, 180, true))
    return "Absence notes must be 180 characters or fewer.";
  return null;
}

/** A nullable non-negative number with at most two decimals, matching numeric(5,2). */
function isAmount(value: number | null, max: number): boolean {
  return (
    value === null ||
    (Number.isFinite(value) &&
      value >= 0 &&
      value <= max &&
      Math.abs(Math.round(value * 100) - value * 100) < 1e-6)
  );
}

/** How far from today a new occurrence record may be dated. */
const NEW_OCCURRENCE_WINDOW_DAYS = 2 * 366;

/**
 * Occurrence records only make sense near the plan, so new ones far in the past
 * or future are refused; existing records keep their dates.
 */
function newOccurrenceError(
  current: MaintenanceState,
  incoming: MaintenanceState,
): string | null {
  const today = new Date().toISOString().slice(0, 10);
  const earliest = addDaysISO(today, -NEW_OCCURRENCE_WINDOW_DAYS);
  const latest = addDaysISO(today, NEW_OCCURRENCE_WINDOW_DAYS);
  for (const occurrenceId of Object.keys(incoming.occurrences)) {
    if (occurrenceId in current.occurrences) continue;
    const { date } = splitOccurrenceId(occurrenceId);
    if (date < earliest || date > latest)
      return "Occurrences can only be recorded within two years of today.";
  }
  return null;
}

function validateState(state: MaintenanceState): string | null {
  if (
    state.schemaVersion !== 1 ||
    !Number.isInteger(state.revision) ||
    state.revision < 0
  ) {
    return "Unsupported maintenance plan version.";
  }

  for (const [key, limit] of Object.entries(STATE_LIMITS)) {
    const size =
      key === "occurrences"
        ? Object.keys(state.occurrences).length
        : state[key as Exclude<keyof typeof STATE_LIMITS, "occurrences">]
            .length;
    if (size > limit)
      return `A plan can hold at most ${limit.toLocaleString("en-US")} ${key}.`;
  }

  const teamIds = new Set<string>();
  for (const person of state.team) {
    if (!isTrimmed(person.id, 120) || !isTrimmed(person.name, 80)) {
      return "Every team member needs an ID and a name of 80 characters or fewer.";
    }
    if (person.email && !isEmail(person.email))
      return `Team member “${person.name}” has an invalid email address.`;
    const scheduleError = validateWorkSchedule(person.schedule, person.name);
    if (scheduleError) return scheduleError;
    if (!isAmount(person.weeklyHours, 100))
      return `Team member “${person.name}” needs weekly hours between 0 and 100 (at most two decimals).`;
    if (!isAmount(person.vacationDays, 365))
      return `Team member “${person.name}” needs holiday days between 0 and 365 (at most two decimals).`;
    if (teamIds.has(person.id)) return "Team member IDs must be unique.";
    teamIds.add(person.id);
    if (person.accountLinked && !person.email)
      return `Team member “${person.name}” cannot be linked without an email address.`;
  }
  const emails = state.team
    .map((person) => (person.email ? normalizeEmail(person.email) : undefined))
    .filter((email): email is string => Boolean(email));
  if (new Set(emails).size !== emails.length)
    return "Team member email addresses must be unique.";

  const groupIds = new Set<string>();
  for (const group of state.groups) {
    if (!isTrimmed(group.id, 120) || !isTrimmed(group.name, 100))
      return "Every task group needs a name of 100 characters or fewer.";
    if (groupIds.has(group.id)) return "Task group IDs must be unique.";
    groupIds.add(group.id);
    const error = validatePolicy(
      group.policy,
      teamIds,
      `Group “${group.name}”`,
    );
    if (error) return error;
  }
  const taskIds = new Set<string>();
  for (const task of state.tasks) {
    if (!isTrimmed(task.id, 120) || !isTrimmed(task.title, 160))
      return "Every task needs a title of 160 characters or fewer.";
    if (!isTrimmed(task.description, 1000, true))
      return `Task “${task.title}” has a description over 1000 characters.`;
    if (taskIds.has(task.id)) return "Task IDs must be unique.";
    taskIds.add(task.id);
    if (!isValidISODate(task.startDate))
      return `Task “${task.title}” has an invalid start date.`;
    if (
      !Number.isInteger(task.intervalWeeks) ||
      task.intervalWeeks < 1 ||
      task.intervalWeeks > 52
    ) {
      return `Task “${task.title}” must repeat every 1–52 weeks.`;
    }
    if (
      task.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
    ) {
      return `Task “${task.title}” has an invalid weekday.`;
    }
    if (new Set(task.weekdays).size !== task.weekdays.length)
      return `Task “${task.title}” has duplicate weekdays.`;
    if (task.time !== null && !isValidTime(task.time))
      return `Task “${task.title}” has an invalid time.`;
    if (task.groupId) {
      if (!groupIds.has(task.groupId))
        return `Task “${task.title}” references a missing group.`;
      if (task.policy)
        return `Task “${task.title}” should inherit its group's assignment policy.`;
    } else {
      if (!task.policy)
        return `Standalone task “${task.title}” needs an assignment policy.`;
      const error = validatePolicy(
        task.policy,
        teamIds,
        `Task “${task.title}”`,
      );
      if (error) return error;
    }
  }

  const teamIdSet = new Set<string>();
  for (const team of state.teams) {
    if (!isTrimmed(team.id, 120) || !isTrimmed(team.name, 100))
      return "Every team needs a name of 100 characters or fewer.";
    if (teamIdSet.has(team.id)) return "Team IDs must be unique.";
    teamIdSet.add(team.id);
    if (typeof team.shareAbsences !== "boolean")
      return `Team “${team.name}” has an invalid absence sharing setting.`;
    if (new Set(team.memberIds).size !== team.memberIds.length)
      return `Team “${team.name}” lists a person more than once.`;
    if (team.memberIds.some((id) => !teamIds.has(id)))
      return `Team “${team.name}” includes a person who is not in the team list.`;
  }

  const absenceIds = new Set<string>();
  for (const absence of state.absences) {
    if (!isTrimmed(absence.id, 120) || absenceIds.has(absence.id))
      return "Absence IDs must be unique.";
    absenceIds.add(absence.id);
    if (!teamIds.has(absence.memberId))
      return "An absence references a person who is not in the team.";
    const error = absenceError(absence);
    if (error) return error;
    if (!absenceStatusValues.includes(absence.status))
      return "An absence has an unknown approval status.";
    if (
      absence.reviewedAt !== null &&
      Number.isNaN(Date.parse(absence.reviewedAt))
    )
      return "An absence has an invalid review time.";
  }

  for (const [occurrenceId, record] of Object.entries(state.occurrences)) {
    const { taskId, date } = splitOccurrenceId(occurrenceId);
    if (!taskIds.has(taskId))
      return "An occurrence references a task that no longer exists.";
    if (!isValidISODate(date)) return "An occurrence has an invalid date.";
    if (record.assigneeOverrideId && !teamIds.has(record.assigneeOverrideId)) {
      return "An occurrence override references a person who is not in the team.";
    }
  }

  return null;
}

export type SaveStateResult =
  | { ok: true; state: MaintenanceState }
  | { ok: false; state: MaintenanceState };

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Record IDs are global primary keys; refuse IDs that another organization already
 * uses so one tenant can never overwrite, delete or reference another tenant's
 * rows. Together with validateState (every reference must point into the same
 * state), this keeps rosters, absences and overrides inside one organization.
 */
async function assertIdsBelongTo(
  tx: Transaction,
  orgId: string,
  state: MaintenanceState,
): Promise<void> {
  const checks = [
    { table: teamMembers, ids: state.team.map((row) => row.id) },
    { table: taskGroups, ids: state.groups.map((row) => row.id) },
    { table: tasks, ids: state.tasks.map((row) => row.id) },
    { table: teams, ids: state.teams.map((row) => row.id) },
    { table: absences, ids: state.absences.map((row) => row.id) },
  ];
  for (const { table, ids } of checks) {
    if (!ids.length) continue;
    const [taken] = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(inArray(table.id, ids), ne(table.organizationId, orgId)))
      .limit(1);
    if (taken) throw new Error(`The ID “${taken.id}” is already in use.`);
  }
}

/** The owner must stay on the roster and active; ownership moves only by transfer. */
function ownerError(
  current: MaintenanceState,
  incoming: MaintenanceState,
): string | null {
  for (const owner of current.team.filter(
    (person) => person.role === "owner",
  )) {
    const next = incoming.team.find((person) => person.id === owner.id);
    if (!next)
      return `${owner.name} owns this organization and cannot be removed.`;
    if (!next.active)
      return `${owner.name} owns this organization and cannot be deactivated.`;
  }
  return null;
}

/** People with a timesheet or expenses keep their records; deactivate them instead. */
async function removedMemberError(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  current: MaintenanceState,
  incoming: MaintenanceState,
): Promise<string | null> {
  for (const person of current.team) {
    if (incoming.team.some((candidate) => candidate.id === person.id)) continue;
    const [time] = await tx
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(eq(timeEntries.memberId, person.id))
      .limit(1);
    const [expense] = await tx
      .select({ id: expenses.id })
      .from(expenses)
      .where(eq(expenses.memberId, person.id))
      .limit(1);
    if (time || expense)
      return `${person.name} has tracked time or expenses. Deactivate them instead of removing them.`;
  }
  return null;
}

export async function saveState(
  orgId: string,
  incoming: MaintenanceState,
  actor: Actor,
): Promise<SaveStateResult> {
  incoming = trimState(incoming);
  const validationError = validateState(incoming);
  if (validationError) throw new Error(validationError);

  let conflict = false;
  const removedFiles: string[] = [];
  await db.transaction(async (tx) => {
    const lockedRows = await tx
      .select({ revision: organizations.revision })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .for("update");
    const revision = lockedRows[0]?.revision;
    if (revision === undefined) throw new OrganizationNotFoundError();

    if (revision !== incoming.revision) {
      conflict = true;
      return;
    }

    const current = await loadState(orgId, tx);
    const ownerProblem =
      ownerError(current, incoming) ??
      (await removedMemberError(tx, current, incoming));
    if (ownerProblem) throw new Error(ownerProblem);
    const occurrenceProblem = newOccurrenceError(current, incoming);
    if (occurrenceProblem) throw new Error(occurrenceProblem);
    await assertIdsBelongTo(tx, orgId, incoming);
    // Calendars belong to the organization; the stored list is the truth.
    const calendarIds = new Set(
      current.holidayCalendars.map((calendar) => calendar.id),
    );
    for (const person of incoming.team)
      if (
        person.holidayCalendarId &&
        !calendarIds.has(person.holidayCalendarId)
      )
        throw new Error(
          `Team member “${person.name}” uses a public holiday calendar that doesn't exist.`,
        );

    for (const [index, person] of incoming.team.entries()) {
      const previousIndex = current.team.findIndex(
        (candidate) => candidate.id === person.id,
      );
      const previous = current.team[previousIndex];
      if (!previous || previousIndex !== index || !same(previous, person)) {
        const [persisted] = await tx
          .select({ userId: teamMembers.userId })
          .from(teamMembers)
          .where(
            and(
              eq(teamMembers.id, person.id),
              eq(teamMembers.organizationId, orgId),
            ),
          );
        await tx
          .insert(teamMembers)
          .values({
            id: person.id,
            organizationId: orgId,
            name: person.name,
            email: person.email === null ? null : normalizeEmail(person.email),
            active: person.active,
            userId: persisted?.userId ?? null,
            sortOrder: index,
            weeklyHours: person.weeklyHours,
            vacationDays: person.vacationDays,
            holidayCalendarId: person.holidayCalendarId,
          })
          .onConflictDoUpdate({
            target: teamMembers.id,
            set: {
              name: person.name,
              email:
                person.email === null ? null : normalizeEmail(person.email),
              userId: persisted?.userId ?? null,
              active: person.active,
              sortOrder: index,
              weeklyHours: person.weeklyHours,
              vacationDays: person.vacationDays,
              holidayCalendarId: person.holidayCalendarId,
            },
            setWhere: eq(teamMembers.organizationId, orgId),
          });
        // Deactivation revokes the feed URL, so reactivating issues a new one.
        if (previous?.active && !person.active)
          await revokeFeeds(tx, [person.id]);
      }
      if (!previous || !same(previous.schedule, person.schedule)) {
        await tx.delete(workRules).where(eq(workRules.memberId, person.id));
        await tx
          .delete(workExceptions)
          .where(eq(workExceptions.memberId, person.id));
        if (person.schedule.rules.length)
          await tx.insert(workRules).values(
            person.schedule.rules.map((rule, sortOrder) => ({
              ...rule,
              memberId: person.id,
              sortOrder,
            })),
          );
        if (person.schedule.exceptions.length)
          await tx.insert(workExceptions).values(
            person.schedule.exceptions.map((exception) => ({
              ...exception,
              memberId: person.id,
            })),
          );
      }
    }

    const changedGroups = incoming.groups.filter(
      (group) =>
        !same(
          current.groups.find((candidate) => candidate.id === group.id),
          group,
        ),
    );
    // Clear rosters of changed and removed groups, then re-insert changed ones.
    const rewrittenGroupIds = [
      ...changedGroups.map((group) => group.id),
      ...current.groups
        .filter(
          (group) =>
            !incoming.groups.some((candidate) => candidate.id === group.id),
        )
        .map((group) => group.id),
    ];
    if (rewrittenGroupIds.length)
      await tx
        .delete(taskGroupMembers)
        .where(inArray(taskGroupMembers.groupId, rewrittenGroupIds));
    for (const group of changedGroups) {
      const values = {
        name: group.name,
        policyMode: group.policy.mode,
        rotationCycle: group.policy.rotationCycle,
        anchorDate: group.policy.anchorDate,
      };
      await tx
        .insert(taskGroups)
        .values({ id: group.id, organizationId: orgId, ...values })
        .onConflictDoUpdate({
          target: taskGroups.id,
          set: values,
          setWhere: eq(taskGroups.organizationId, orgId),
        });
    }
    for (const group of changedGroups)
      await tx.insert(taskGroupMembers).values(
        group.policy.memberIds.map((memberId, position) => ({
          groupId: group.id,
          memberId,
          position,
        })),
      );

    for (const task of incoming.tasks) {
      const previous = current.tasks.find(
        (candidate) => candidate.id === task.id,
      );
      if (!previous || !same(previous, task)) {
        const values = {
          title: task.title,
          description: task.description,
          groupId: task.groupId,
          policyMode: task.policy?.mode ?? null,
          policyRotationCycle: task.policy?.rotationCycle ?? null,
          policyAnchorDate: task.policy?.anchorDate ?? null,
          weekdays: task.weekdays,
          intervalWeeks: task.intervalWeeks,
          startDate: task.startDate,
          time: task.time,
        };
        await tx
          .insert(tasks)
          .values({ id: task.id, organizationId: orgId, ...values })
          .onConflictDoUpdate({
            target: tasks.id,
            set: values,
            setWhere: eq(tasks.organizationId, orgId),
          });
        await tx
          .delete(taskPolicyMembers)
          .where(eq(taskPolicyMembers.taskId, task.id));
        if (task.policy)
          await tx.insert(taskPolicyMembers).values(
            task.policy.memberIds.map((memberId, position) => ({
              taskId: task.id,
              memberId,
              position,
            })),
          );
      }
    }

    for (const team of incoming.teams) {
      const previous = current.teams.find(
        (candidate) => candidate.id === team.id,
      );
      if (previous && same(previous, team)) continue;
      const values = { name: team.name, shareAbsences: team.shareAbsences };
      await tx
        .insert(teams)
        .values({ id: team.id, organizationId: orgId, ...values })
        .onConflictDoUpdate({
          target: teams.id,
          set: values,
          setWhere: eq(teams.organizationId, orgId),
        });
      await tx
        .delete(teamMemberships)
        .where(eq(teamMemberships.teamId, team.id));
      if (team.memberIds.length)
        await tx
          .insert(teamMemberships)
          .values(
            team.memberIds.map((memberId) => ({ teamId: team.id, memberId })),
          );
    }
    for (const team of current.teams) {
      if (!incoming.teams.some((candidate) => candidate.id === team.id)) {
        await tx
          .delete(teams)
          .where(and(eq(teams.id, team.id), eq(teams.organizationId, orgId)));
      }
    }

    for (const absence of incoming.absences) {
      const previous = current.absences.find(
        (candidate) => candidate.id === absence.id,
      );
      if (!previous || !same(previous, absence)) {
        const values = {
          memberId: absence.memberId,
          type: absence.type,
          startDate: absence.startDate,
          endDate: absence.endDate,
          startTime: absence.startTime,
          endTime: absence.endTime,
          note: absence.note,
          status: absence.status,
          // A reviewer who is no longer on the roster is forgotten, as the
          // foreign key would do when they are removed.
          reviewedBy:
            absence.reviewedBy &&
            incoming.team.some((person) => person.id === absence.reviewedBy)
              ? absence.reviewedBy
              : null,
          reviewedAt: absence.reviewedAt ? new Date(absence.reviewedAt) : null,
          // A request that is new, reopened or asks for different time off
          // notifies the approvers again.
          ...(absence.status === "pending" &&
          (previous?.status !== "pending" || !sameRequest(previous, absence))
            ? { requestedAt: new Date() }
            : {}),
        };
        await tx
          .insert(absences)
          .values({ id: absence.id, organizationId: orgId, ...values })
          .onConflictDoUpdate({
            target: absences.id,
            set: values,
            setWhere: eq(absences.organizationId, orgId),
          });
      }
    }

    for (const [occurrenceId, record] of Object.entries(incoming.occurrences)) {
      const previous = current.occurrences[occurrenceId];
      if (!previous || !same(previous, record)) {
        await tx
          .insert(occurrenceRecords)
          .values({
            ...splitOccurrenceId(occurrenceId),
            completed: record.completed ?? false,
            assigneeOverrideId: record.assigneeOverrideId ?? null,
          })
          .onConflictDoUpdate({
            target: [occurrenceRecords.taskId, occurrenceRecords.date],
            set: {
              completed: record.completed ?? false,
              assigneeOverrideId: record.assigneeOverrideId ?? null,
            },
          });
      }
    }

    for (const occurrenceId of Object.keys(current.occurrences)) {
      if (!(occurrenceId in incoming.occurrences)) {
        const { taskId, date } = splitOccurrenceId(occurrenceId);
        await tx
          .delete(occurrenceRecords)
          .where(
            and(
              eq(occurrenceRecords.taskId, taskId),
              eq(occurrenceRecords.date, date),
            ),
          );
      }
    }
    for (const absence of current.absences) {
      if (!incoming.absences.some((candidate) => candidate.id === absence.id)) {
        await tx
          .delete(absences)
          .where(
            and(
              eq(absences.id, absence.id),
              eq(absences.organizationId, orgId),
            ),
          );
      }
    }
    for (const task of current.tasks) {
      if (!incoming.tasks.some((candidate) => candidate.id === task.id)) {
        await tx
          .delete(tasks)
          .where(and(eq(tasks.id, task.id), eq(tasks.organizationId, orgId)));
      }
    }
    for (const group of current.groups) {
      if (!incoming.groups.some((candidate) => candidate.id === group.id)) {
        await tx
          .delete(taskGroups)
          .where(
            and(
              eq(taskGroups.id, group.id),
              eq(taskGroups.organizationId, orgId),
            ),
          );
      }
    }
    for (const person of current.team) {
      if (!incoming.team.some((candidate) => candidate.id === person.id)) {
        const [removed] = await tx
          .delete(teamMembers)
          .where(
            and(
              eq(teamMembers.id, person.id),
              eq(teamMembers.organizationId, orgId),
            ),
          )
          .returning({ avatarFileId: teamMembers.avatarFileId });
        removedFiles.push(...(await releaseFiles(tx, [removed?.avatarFileId])));
      }
    }

    await recordAudit(tx, orgId, actor, diffStates(current, incoming));
    await tx
      .update(organizations)
      .set({ revision: revision + 1 })
      .where(eq(organizations.id, orgId));
  });

  await removeObjects(removedFiles);
  return { ok: !conflict, state: await loadState(orgId) };
}
