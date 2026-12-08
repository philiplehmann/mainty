import { and, asc, eq } from "drizzle-orm";
import {
  type AbsenceInput,
  withReview,
} from "../../../../shared/absence-review";
import type {
  Absence,
  AbsenceMessage,
  AbsenceStatus,
  Viewer,
} from "../../../../shared/types";
import { db } from "../../../db/connection";
import { absenceMessages, absences, teamMembers } from "../../../db/schema";
import { RequestError } from "../../utils/errors";
import { actorOf, reject, saveChange } from "../state/service";

function canManage(
  viewer: Viewer,
  absence: Pick<Absence, "memberId">,
): boolean {
  return viewer.isAdmin || absence.memberId === viewer.teamMemberId;
}

export function addAbsence(
  orgId: string,
  viewer: Viewer,
  absence: AbsenceInput,
) {
  return saveChange(
    orgId,
    actorOf(viewer),
    (current) =>
      canManage(viewer, absence)
        ? {
            ...current,
            absences: [
              ...current.absences,
              withReview(viewer, undefined, absence),
            ],
          }
        : reject(403, "Team members may only add their own absences."),
    "Unable to add absence.",
  );
}

export function updateAbsence(
  orgId: string,
  viewer: Viewer,
  absenceId: string,
  absence: AbsenceInput,
) {
  return saveChange(
    orgId,
    actorOf(viewer),
    (current) => {
      const existing = current.absences.find(({ id }) => id === absenceId);
      if (!existing) return reject(404, "Absence not found.");
      if (!canManage(viewer, existing) || !canManage(viewer, absence))
        return reject(403, "Team members may only edit their own absences.");
      return {
        ...current,
        absences: current.absences.map((candidate) =>
          candidate.id === existing.id
            ? withReview(viewer, existing, { ...absence, id: existing.id })
            : candidate,
        ),
      };
    },
    "Unable to update absence.",
  );
}

export function removeAbsence(
  orgId: string,
  viewer: Viewer,
  absenceId: string,
) {
  return saveChange(
    orgId,
    actorOf(viewer),
    (current) => {
      const existing = current.absences.find(({ id }) => id === absenceId);
      if (!existing) return reject(404, "Absence not found.");
      if (!canManage(viewer, existing))
        return reject(403, "Team members may only remove their own absences.");
      return {
        ...current,
        absences: current.absences.filter(({ id }) => id !== existing.id),
      };
    },
    "Unable to remove absence.",
  );
}

/** Approves, rejects or reopens an absence; an optional message goes to its thread. */
export async function reviewAbsence(
  orgId: string,
  viewer: Viewer,
  absenceId: string,
  review: { status: AbsenceStatus; message?: string },
) {
  const message = review.message?.trim() ?? "";
  const result = await saveChange(
    orgId,
    actorOf(viewer),
    (current) => {
      const existing = current.absences.find(({ id }) => id === absenceId);
      if (!existing) return reject(404, "Absence not found.");
      if (existing.status === review.status) return current;
      const decided = review.status !== "pending";
      return {
        ...current,
        absences: current.absences.map((candidate) =>
          candidate.id === existing.id
            ? {
                ...candidate,
                status: review.status,
                reviewedBy: decided ? viewer.teamMemberId : null,
                reviewedAt: decided ? new Date().toISOString() : null,
              }
            : candidate,
        ),
      };
    },
    "Unable to review the absence.",
  );
  if (result.status === 200 && message)
    await postAbsenceMessage(orgId, viewer, absenceId, message);
  return result;
}

type MessageRow = typeof absenceMessages.$inferSelect;

function toMessage(row: MessageRow): AbsenceMessage {
  return {
    id: row.id,
    absenceId: row.absenceId,
    authorMemberId: row.authorMemberId,
    authorName: row.authorName,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Messages on absences the viewer may discuss: administrators see every
 * thread, team members only those on their own absences.
 */
export async function listAbsenceMessages(
  orgId: string,
  viewer: Viewer,
  memberId?: string,
): Promise<AbsenceMessage[]> {
  const owner = viewer.isAdmin ? memberId : viewer.teamMemberId;
  if (!viewer.isAdmin && memberId && memberId !== viewer.teamMemberId)
    return [];
  const rows = await db
    .select({ message: absenceMessages })
    .from(absenceMessages)
    .innerJoin(absences, eq(absences.id, absenceMessages.absenceId))
    .where(
      and(
        eq(absenceMessages.organizationId, orgId),
        eq(absences.organizationId, orgId),
        owner ? eq(absences.memberId, owner) : undefined,
      ),
    )
    .orderBy(asc(absenceMessages.createdAt), asc(absenceMessages.id))
    .limit(5000);
  return rows.map(({ message }) => toMessage(message));
}

export async function postAbsenceMessage(
  orgId: string,
  viewer: Viewer,
  absenceId: string,
  text: string,
): Promise<AbsenceMessage> {
  const body = text.trim();
  if (!body || body.length > 1000)
    throw new RequestError(400, "Write a message of up to 1000 characters.");
  const [absence] = await db
    .select({ memberId: absences.memberId })
    .from(absences)
    .where(and(eq(absences.id, absenceId), eq(absences.organizationId, orgId)));
  if (!absence || !canManage(viewer, absence))
    throw new RequestError(404, "Absence not found.");
  const [author] = await db
    .select({ name: teamMembers.name })
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.id, viewer.teamMemberId),
        eq(teamMembers.organizationId, orgId),
      ),
    );
  const [row] = await db
    .insert(absenceMessages)
    .values({
      id: `message-${crypto.randomUUID()}`,
      organizationId: orgId,
      absenceId,
      authorMemberId: viewer.teamMemberId,
      authorName: author?.name ?? viewer.name,
      body,
    })
    .returning();
  if (!row) throw new RequestError(400, "The message could not be saved.");
  return toMessage(row);
}
