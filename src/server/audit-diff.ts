import { absenceTypeLabel } from "../shared/availability";
import { splitOccurrenceId } from "../shared/occurrences";
import type { Absence, AuditChanges, MaintenanceState } from "../shared/types";

/** One audit log entry before it is stored. */
export interface AuditInput {
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  changes: AuditChanges | null;
}

export type FieldChanges = Record<string, { from: unknown; to: unknown }>;

/** Deep equality for the plain JSON values the audit log stores. */
export function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * The listed fields whose values differ, as `{ field: { from, to } }`. `show`
 * changes what is recorded, e.g. to mask a secret; equality uses the raw values.
 */
export function fieldChanges<T extends object>(
  before: T,
  after: T,
  fields: readonly (keyof T & string)[],
  show: (value: T, field: keyof T & string) => unknown = (value, field) =>
    value[field],
): FieldChanges {
  const changes: FieldChanges = {};
  for (const field of fields) {
    if (!same(before[field], after[field]))
      changes[field] = {
        from: show(before, field) ?? null,
        to: show(after, field) ?? null,
      };
  }
  return changes;
}

function pick<T extends object>(
  record: T,
  fields: readonly (keyof T & string)[],
): Record<string, unknown> {
  return Object.fromEntries(fields.map((field) => [field, record[field]]));
}

interface Collection<T extends { id: string }> {
  entityType: string;
  fields: readonly (keyof T & string)[];
  label: (record: T) => string;
}

/** Created, updated and deleted records between two versions of a list. */
function diffCollection<T extends { id: string }>(
  before: T[],
  after: T[],
  { entityType, fields, label }: Collection<T>,
): AuditInput[] {
  const events: AuditInput[] = [];
  const previous = new Map(before.map((record) => [record.id, record]));
  const next = new Map(after.map((record) => [record.id, record]));
  for (const record of after) {
    const old = previous.get(record.id);
    if (!old) {
      events.push({
        action: `${entityType}.created`,
        entityType,
        entityId: record.id,
        summary: `Added ${label(record)}`,
        changes: { after: pick(record, fields) },
      });
      continue;
    }
    const changes = fieldChanges(old, record, fields);
    if (Object.keys(changes).length)
      events.push({
        action: `${entityType}.updated`,
        entityType,
        entityId: record.id,
        summary: `Changed ${label(record)}`,
        changes,
      });
  }
  for (const record of before) {
    if (next.has(record.id)) continue;
    events.push({
      action: `${entityType}.deleted`,
      entityType,
      entityId: record.id,
      summary: `Removed ${label(record)}`,
      changes: { before: pick(record, fields) },
    });
  }
  return events;
}

function nameLookup(...states: MaintenanceState[]) {
  const names = new Map<string, string>();
  for (const state of states)
    for (const member of state.team) names.set(member.id, member.name);
  return (id: string | null | undefined) =>
    (id && names.get(id)) ?? "an unknown member";
}

function describeAbsence(
  absence: Absence,
  memberName: (id: string) => string,
): string {
  const dates =
    absence.startDate === absence.endDate
      ? absence.startDate
      : `${absence.startDate} – ${absence.endDate}`;
  const hours =
    absence.startTime && absence.endTime
      ? ` ${absence.startTime}–${absence.endTime}`
      : "";
  return `${absenceTypeLabel(absence.type).toLowerCase()} for ${memberName(absence.memberId)} (${dates}${hours})`;
}

/** Audit entries for everything a plan save changes. */
export function diffStates(
  current: MaintenanceState,
  incoming: MaintenanceState,
): AuditInput[] {
  const memberName = nameLookup(incoming, current);
  const taskTitles = new Map(
    [...current.tasks, ...incoming.tasks].map((task) => [task.id, task.title]),
  );
  const events = [
    ...diffCollection(current.team, incoming.team, {
      entityType: "member",
      fields: [
        "name",
        "email",
        "active",
        "weeklyHours",
        "vacationDays",
        "holidayCalendarId",
      ],
      label: (member) => `team member “${member.name}”`,
    }),
    ...diffCollection(current.groups, incoming.groups, {
      entityType: "group",
      fields: ["name", "policy"],
      label: (group) => `group “${group.name}”`,
    }),
    ...diffCollection(current.tasks, incoming.tasks, {
      entityType: "task",
      fields: [
        "title",
        "description",
        "groupId",
        "policy",
        "weekdays",
        "intervalWeeks",
        "startDate",
        "time",
      ],
      label: (task) => `task “${task.title}”`,
    }),
    ...diffCollection(current.teams, incoming.teams, {
      entityType: "team",
      fields: ["name", "shareAbsences", "memberIds"],
      label: (team) => `team “${team.name}”`,
    }),
    ...diffCollection(current.absences, incoming.absences, {
      entityType: "absence",
      fields: [
        "memberId",
        "type",
        "startDate",
        "endDate",
        "startTime",
        "endTime",
        "note",
        "status",
      ],
      label: (absence) => describeAbsence(absence, memberName),
    }),
  ];

  for (const member of incoming.team) {
    const old = current.team.find((candidate) => candidate.id === member.id);
    if (old && !same(old.schedule, member.schedule))
      events.push({
        action: "schedule.updated",
        entityType: "schedule",
        entityId: member.id,
        summary: `Changed the working schedule of ${member.name}`,
        changes: { schedule: { from: old.schedule, to: member.schedule } },
      });
  }

  for (const id of new Set([
    ...Object.keys(current.occurrences),
    ...Object.keys(incoming.occurrences),
  ])) {
    const before = current.occurrences[id] ?? {};
    const after = incoming.occurrences[id] ?? {};
    const { taskId, date } = splitOccurrenceId(id);
    const title = taskTitles.get(taskId) ?? "a removed task";
    const label = `“${title}” on ${date}`;
    if (Boolean(before.completed) !== Boolean(after.completed))
      events.push({
        action: after.completed
          ? "occurrence.completed"
          : "occurrence.reopened",
        entityType: "occurrence",
        entityId: id,
        summary: after.completed
          ? `Marked ${label} as done`
          : `Reopened ${label}`,
        changes: null,
      });
    if (
      (before.assigneeOverrideId ?? null) !== (after.assigneeOverrideId ?? null)
    )
      events.push({
        action: "occurrence.reassigned",
        entityType: "occurrence",
        entityId: id,
        summary: after.assigneeOverrideId
          ? `Assigned ${label} to ${memberName(after.assigneeOverrideId)}`
          : `Reset ${label} to automatic assignment`,
        changes: {
          assigneeOverrideId: {
            from: before.assigneeOverrideId ?? null,
            to: after.assigneeOverrideId ?? null,
          },
        },
      });
  }
  return events;
}
