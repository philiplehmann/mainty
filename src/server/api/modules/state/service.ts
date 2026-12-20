import { withReview } from "../../../../shared/absence-review";
import type { AbsenceInput } from "../../../../shared/api/absences";
import type { ChangeResponse } from "../../../../shared/api/state";
import { splitOccurrenceId } from "../../../../shared/occurrences";
import { canManageMember } from "../../../../shared/permissions";
import type { Actor, MaintenanceState, Viewer } from "../../../../shared/types";
import { actorOf } from "../../../db/audit";
import { loadState, saveState, trimState } from "../../../db/repository";
import { taskOccursOn } from "../../../scheduler";

export type Rejection = { status: 400 | 403 | 404; body: { error: string } };

export type ChangeResult =
  { status: 200 | 409; body: ChangeResponse } | Rejection;

export function reject(status: Rejection["status"], error: string): Rejection {
  return { status, body: { error } };
}

function isRejection(value: object): value is Rejection {
  return "status" in value && "body" in value;
}

/**
 * Saves `next` with conflict detection: a stale revision yields 409 and the
 * latest state; validation errors yield 400.
 */
async function persist(
  orgId: string,
  actor: Actor,
  next: MaintenanceState,
  fallbackError: string,
): Promise<ChangeResult> {
  try {
    const saved = await saveState(orgId, next, actor);
    return saved.ok
      ? { status: 200, body: { conflict: false, state: saved.state } }
      : { status: 409, body: { conflict: true, state: saved.state } };
  } catch (error) {
    return reject(400, error instanceof Error ? error.message : fallbackError);
  }
}

/**
 * The plan as the viewer may see it. Absence notes are private to the person
 * concerned and the administrators; everyone else gets them blanked.
 */
export function stateForViewer(
  state: MaintenanceState,
  viewer: Pick<Viewer, "isAdmin" | "teamMemberId">,
): MaintenanceState {
  if (viewer.isAdmin) return state;
  return {
    ...state,
    absences: state.absences.map((absence) =>
      canManageMember(viewer, absence.memberId) || !absence.note
        ? absence
        : { ...absence, note: "" },
    ),
  };
}

/** A change result with its state limited to what the viewer may see. */
export function resultForViewer(
  result: ChangeResult,
  viewer: Pick<Viewer, "isAdmin" | "teamMemberId">,
): ChangeResult {
  if (result.status !== 200 && result.status !== 409) return result;
  return {
    ...result,
    body: { ...result.body, state: stateForViewer(result.body.state, viewer) },
  };
}

/** Applies a change to the latest state and saves it. */
export async function saveChange(
  orgId: string,
  actor: Actor,
  change: (current: MaintenanceState) => MaintenanceState | Rejection,
  fallbackError: string,
): Promise<ChangeResult> {
  const next = change(await loadState(orgId));
  return isRejection(next) ? next : persist(orgId, actor, next, fallbackError);
}

/** Saves a full plan submitted by the viewer, within what their role allows. */
export async function saveSubmittedState(
  orgId: string,
  incoming: MaintenanceState,
  viewer: Viewer,
): Promise<ChangeResult> {
  const current = await loadState(orgId);
  // Calendars change through their own endpoints; a member left without a
  // calendar field (an older client) keeps theirs.
  incoming = {
    ...incoming,
    holidayCalendars: current.holidayCalendars,
    team: incoming.team.map((member) =>
      member.holidayCalendarId === undefined
        ? {
            ...member,
            holidayCalendarId:
              current.team.find((old) => old.id === member.id)
                ?.holidayCalendarId ?? null,
          }
        : member,
    ),
  };
  // Trimmed first, so a stray space doesn't count as a change below.
  incoming = trimState(incoming);
  // The role checks below compare against `current`. Requiring the submission to
  // be based on that same revision means saveState's row lock refuses the write
  // if anything was committed after it, so a stale snapshot can never be saved
  // over newer changes (such as the caller's own deactivation).
  if (incoming.revision !== current.revision)
    return { status: 409, body: { conflict: true, state: current } };
  const next = prepareStateUpdate(current, incoming, viewer);
  return isRejection(next)
    ? next
    : persist(orgId, actorOf(viewer), next, "Unable to save the plan.");
}

/**
 * JSON with object keys sorted. Request validation rebuilds objects in schema
 * order, so the same plan can arrive with its keys in another order.
 */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        )
      : item,
  );
}

/** An absence without the approval fields the server sets. */
function absenceInput({
  status: _status,
  reviewedBy: _reviewedBy,
  reviewedAt: _reviewedAt,
  ...input
}: MaintenanceState["absences"][number]): AbsenceInput {
  return input;
}

/** Records sorted by id, to compare lists whatever their order. */
function byId<T extends { id: string }>(records: readonly T[]): T[] {
  return [...records].sort((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
  );
}

function isStateAdminOnlyChange(
  current: MaintenanceState,
  incoming: MaintenanceState,
): boolean {
  return (["team", "groups", "tasks", "teams"] as const).some(
    (key) => canonicalJson(current[key]) !== canonicalJson(incoming[key]),
  );
}

/** Fields the server, not the client, decides. */
function managedFieldError(
  current: MaintenanceState,
  incoming: MaintenanceState,
): string | null {
  for (const member of incoming.team) {
    const old = current.team.find((candidate) => candidate.id === member.id);
    if (member.accountLinked !== (old?.accountLinked ?? false))
      return "Account links are managed by verified sign-in and administrator unlinking.";
    if (member.role !== undefined && member.role !== (old?.role ?? "member"))
      return "Roles change through the role and ownership settings.";
  }
  return null;
}

/**
 * Checks a full-state save against the viewer's role and returns the state to
 * persist. Team members may only change their own absences and occurrence
 * completion; everything else is reset to the current state.
 */
function prepareStateUpdate(
  current: MaintenanceState,
  incoming: MaintenanceState,
  viewer: Viewer,
): MaintenanceState | Rejection {
  const managedError = managedFieldError(current, incoming);
  if (managedError) return reject(403, managedError);
  const team = incoming.team.map((member) => {
    const old = current.team.find((candidate) => candidate.id === member.id);
    return {
      ...member,
      role: old?.role ?? ("member" as const),
      // Photos change only through their own endpoints; a stale copy is ignored.
      avatarFileId: old?.avatarFileId ?? null,
    };
  });
  // Unlink first to re-point a linked member at another address. The owner can't
  // be unlinked, so their email may change while they stay linked to their account.
  if (
    team.some((member) => {
      const previous = current.team.find((old) => old.id === member.id);
      return (
        previous?.accountLinked &&
        previous.role !== "owner" &&
        previous.email?.toLowerCase() !== member.email?.toLowerCase()
      );
    })
  )
    return reject(
      403,
      "A linked team member's email is locked to the verified account. Unlink the account first to change it.",
    );
  // Approval fields always come from the stored absence, never the submission.
  const reviewed = (absence: MaintenanceState["absences"][number]) =>
    withReview(
      viewer,
      current.absences.find((candidate) => candidate.id === absence.id),
      absence,
    );
  if (viewer.isAdmin)
    return { ...incoming, team, absences: incoming.absences.map(reviewed) };

  if (isStateAdminOnlyChange(current, { ...incoming, team }))
    return reject(
      403,
      "Only administrators may change team or schedule configuration.",
    );

  const ownId = viewer.teamMemberId;
  if (incoming.absences.some((absence) => absence.memberId !== ownId))
    return reject(403, "Team members may only manage their own absences.");
  const currentOwn = current.absences.filter(
    (absence) => absence.memberId === ownId,
  );
  // Compare what clients submit: the approval fields aren't part of the input.
  if (
    !viewer.features.includes("absences") &&
    canonicalJson(byId(incoming.absences.map(absenceInput))) !==
      canonicalJson(byId(currentOwn.map(absenceInput)))
  )
    return reject(403, "Absences are turned off for you in this organization.");
  if (
    !viewer.features.includes("planning") &&
    canonicalJson(incoming.occurrences) !== canonicalJson(current.occurrences)
  )
    return reject(
      403,
      "The maintenance plan is turned off for you in this organization.",
    );
  const currentOwnIds = new Set(currentOwn.map((absence) => absence.id));
  if (incoming.absences.some((absence) => !currentOwnIds.has(absence.id)))
    return reject(
      403,
      "Team members may not create absences through bulk state updates.",
    );
  const submittedOwnById = new Map(
    incoming.absences.map((absence) => [absence.id, absence]),
  );

  for (const occurrenceId of new Set([
    ...Object.keys(incoming.occurrences),
    ...Object.keys(current.occurrences),
  ])) {
    if (
      incoming.occurrences[occurrenceId]?.assigneeOverrideId !==
      current.occurrences[occurrenceId]?.assigneeOverrideId
    )
      return reject(
        403,
        "Only administrators may change occurrence assignments.",
      );
  }

  // Members may tick off real occurrences, but not invent records.
  for (const [occurrenceId, record] of Object.entries(incoming.occurrences)) {
    if (occurrenceId in current.occurrences) continue;
    const { taskId, date } = splitOccurrenceId(occurrenceId);
    const task = current.tasks.find((candidate) => candidate.id === taskId);
    if (record.completed !== true || !task || !taskOccursOn(task, date))
      return reject(
        403,
        "Team members may only mark scheduled occurrences as done.",
      );
  }

  return {
    ...incoming,
    team: current.team,
    groups: current.groups,
    teams: current.teams,
    tasks: current.tasks,
    absences: [
      ...current.absences.filter((absence) => absence.memberId !== ownId),
      ...currentOwn.flatMap((absence) => {
        const submitted = submittedOwnById.get(absence.id);
        return submitted ? [reviewed(submitted)] : [];
      }),
    ],
  };
}
