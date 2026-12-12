import type { Absence, Viewer } from "./types";

/** An absence as submitted: the approval fields are decided by the server. */
export type AbsenceInput = Omit<
  Absence,
  "status" | "reviewedBy" | "reviewedAt"
>;

/** Whether two versions ask for the same time off (the note may differ). */
export function sameRequest(left: AbsenceInput, right: AbsenceInput): boolean {
  return (
    left.memberId === right.memberId &&
    left.type === right.type &&
    left.startDate === right.startDate &&
    left.endDate === right.endDate &&
    left.startTime === right.startTime &&
    left.endTime === right.endTime
  );
}

/**
 * Adds the approval fields to a submitted absence, ignoring any the client sent.
 *
 * - Administrators record approved absences and keep the status when editing.
 * - A team member's new absence is a pending request; changing the dates,
 *   hours or reason of an existing one sends it back for review.
 */
export function withReview(
  viewer: Pick<Viewer, "isAdmin" | "teamMemberId">,
  previous: Absence | undefined,
  absence: AbsenceInput,
  now: Date = new Date(),
): Absence {
  const fields: AbsenceInput = {
    id: absence.id,
    memberId: absence.memberId,
    type: absence.type,
    startDate: absence.startDate,
    endDate: absence.endDate,
    startTime: absence.startTime,
    endTime: absence.endTime,
    note: absence.note,
  };
  if (previous && (viewer.isAdmin || sameRequest(previous, absence)))
    return {
      ...fields,
      status: previous.status,
      reviewedBy: previous.reviewedBy,
      reviewedAt: previous.reviewedAt,
    };
  if (viewer.isAdmin)
    return {
      ...fields,
      status: "approved",
      reviewedBy: viewer.teamMemberId,
      reviewedAt: now.toISOString(),
    };
  return { ...fields, status: "pending", reviewedBy: null, reviewedAt: null };
}

/** Rejected absences are kept for the record but don't make anyone unavailable. */
export function isEffective(absence: Pick<Absence, "status">): boolean {
  return absence.status !== "rejected";
}
