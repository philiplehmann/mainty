import { and, desc, eq, gte, inArray, isNull, ne, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { NotificationsSeenResponse } from "../../../../shared/api/notifications";
import { DAY_MS, toClock } from "../../../../shared/dates";
import type {
  AppNotification,
  NotificationFeed,
  Viewer,
} from "../../../../shared/types";
import { db } from "../../../db/connection";
import {
  absences,
  expenseChangeRequests,
  expenses,
  notificationReads,
  teamMembers,
} from "../../../db/schema";

/** At most this many items of each sort are listed. */
const LIMIT = 100;
/** Decisions on the viewer's own requests are listed for this long. */
const DECISION_DAYS = 14;

const reviewers = alias(teamMembers, "reviewers");

type AbsenceRow = typeof absences.$inferSelect;
type ExpenseRow = typeof expenses.$inferSelect;

function absenceItem(
  absence: AbsenceRow,
  memberName: string,
  reviewerName: string | null,
  event: AppNotification["event"],
  at: Date,
): AppNotification {
  return {
    kind: "absence",
    key: `absence:${absence.id}:${event}:${at.toISOString()}`,
    id: absence.id,
    event,
    memberId: absence.memberId,
    memberName,
    reviewerName,
    at: at.toISOString(),
    absence: {
      type: absence.type,
      startDate: absence.startDate,
      endDate: absence.endDate,
      startTime: absence.startTime ? toClock(absence.startTime) : null,
      endTime: absence.endTime ? toClock(absence.endTime) : null,
      note: absence.note,
    },
  };
}

function expenseItem(
  expense: ExpenseRow,
  memberName: string,
  reviewerName: string | null,
  event: AppNotification["event"],
  at: Date,
): AppNotification {
  return {
    kind: "expense",
    key: `expense:${expense.id}:${event}:${at.toISOString()}`,
    id: expense.id,
    event,
    memberId: expense.memberId,
    memberName,
    reviewerName,
    at: at.toISOString(),
    expense: {
      date: expense.date,
      amountCents: expense.amountCents,
      currency: expense.currency,
      comment: expense.comment,
      reviewNote: expense.reviewNote,
    },
  };
}

type ChangeRow = typeof expenseChangeRequests.$inferSelect;

/** A request to remove or lower an expense, or the decision on it. */
function changeItem(
  request: ChangeRow,
  memberName: string,
  reviewerName: string | null,
): AppNotification {
  const event =
    request.status === "pending"
      ? "requested"
      : request.status === "accepted"
        ? "approved"
        : "rejected";
  return {
    kind: "expense",
    key: `expense-request:${request.id}:${event}`,
    id: request.expenseId ?? request.id,
    event,
    memberId: request.memberId,
    memberName,
    reviewerName,
    at: (request.decidedAt ?? request.createdAt).toISOString(),
    expense: {
      date: request.expenseDate,
      amountCents: request.expenseAmountCents,
      currency: request.currency,
      comment: request.comment,
      reviewNote: "",
    },
    change: {
      requestId: request.id,
      kind: request.kind,
      amountCents: request.amountCents,
      reason: request.reason,
      decisionNote: request.decisionNote,
    },
  };
}

/** Requests to remove or lower expenses, waiting for an administrator. */
async function pendingChanges(
  orgId: string,
  viewer: Viewer,
): Promise<AppNotification[]> {
  if (!viewer.features.includes("expenses")) return [];
  const rows = await db
    .select({ request: expenseChangeRequests, memberName: teamMembers.name })
    .from(expenseChangeRequests)
    .innerJoin(teamMembers, eq(teamMembers.id, expenseChangeRequests.memberId))
    .where(
      and(
        eq(expenseChangeRequests.organizationId, orgId),
        eq(expenseChangeRequests.status, "pending"),
        ne(expenseChangeRequests.memberId, viewer.teamMemberId),
      ),
    )
    .orderBy(desc(expenseChangeRequests.createdAt))
    .limit(LIMIT);
  return rows.map(({ request, memberName }) =>
    changeItem(request, memberName, null),
  );
}

/** Recent decisions on the viewer's own requests to remove or lower expenses. */
async function changeDecisions(
  orgId: string,
  viewer: Viewer,
): Promise<AppNotification[]> {
  if (!viewer.features.includes("expenses")) return [];
  const since = new Date(Date.now() - DECISION_DAYS * DAY_MS);
  const rows = await db
    .select({
      request: expenseChangeRequests,
      memberName: teamMembers.name,
      reviewerName: reviewers.name,
    })
    .from(expenseChangeRequests)
    .innerJoin(teamMembers, eq(teamMembers.id, expenseChangeRequests.memberId))
    .leftJoin(reviewers, eq(reviewers.id, expenseChangeRequests.decidedBy))
    .where(
      and(
        eq(expenseChangeRequests.organizationId, orgId),
        eq(expenseChangeRequests.memberId, viewer.teamMemberId),
        inArray(expenseChangeRequests.status, ["accepted", "declined"]),
        or(
          isNull(expenseChangeRequests.decidedBy),
          ne(expenseChangeRequests.decidedBy, viewer.teamMemberId),
        ),
        gte(expenseChangeRequests.decidedAt, since),
      ),
    )
    .orderBy(desc(expenseChangeRequests.decidedAt))
    .limit(LIMIT);
  return rows.map(({ request, memberName, reviewerName }) =>
    changeItem(request, memberName, reviewerName),
  );
}

/** Absence requests and expenses from other people waiting for a decision. */
async function pendingRequests(
  orgId: string,
  viewer: Viewer,
): Promise<AppNotification[]> {
  const [absenceRows, expenseRows] = await Promise.all([
    !viewer.features.includes("absences")
      ? []
      : db
          .select({ absence: absences, memberName: teamMembers.name })
          .from(absences)
          .innerJoin(teamMembers, eq(teamMembers.id, absences.memberId))
          .where(
            and(
              eq(absences.organizationId, orgId),
              eq(absences.status, "pending"),
              ne(absences.memberId, viewer.teamMemberId),
            ),
          )
          .orderBy(desc(absences.requestedAt))
          .limit(LIMIT),
    !viewer.features.includes("expenses")
      ? []
      : db
          .select({ expense: expenses, memberName: teamMembers.name })
          .from(expenses)
          .innerJoin(teamMembers, eq(teamMembers.id, expenses.memberId))
          .where(
            and(
              eq(expenses.organizationId, orgId),
              eq(expenses.status, "pending"),
              ne(expenses.memberId, viewer.teamMemberId),
            ),
          )
          .orderBy(desc(expenses.submittedAt))
          .limit(LIMIT),
  ]);
  return [
    ...absenceRows.map(({ absence, memberName }) =>
      absenceItem(absence, memberName, null, "requested", absence.requestedAt),
    ),
    ...expenseRows.map(({ expense, memberName }) =>
      expenseItem(expense, memberName, null, "requested", expense.submittedAt),
    ),
  ];
}

/**
 * Recent decisions on the viewer's own absences and expenses, made by someone
 * else (an administrator's own entries need no telling).
 */
async function ownDecisions(
  orgId: string,
  viewer: Viewer,
): Promise<AppNotification[]> {
  const since = new Date(Date.now() - DECISION_DAYS * DAY_MS);
  const [absenceRows, expenseRows] = await Promise.all([
    !viewer.features.includes("absences")
      ? []
      : db
          .select({
            absence: absences,
            memberName: teamMembers.name,
            reviewerName: reviewers.name,
          })
          .from(absences)
          .innerJoin(teamMembers, eq(teamMembers.id, absences.memberId))
          .leftJoin(reviewers, eq(reviewers.id, absences.reviewedBy))
          .where(
            and(
              eq(absences.organizationId, orgId),
              eq(absences.memberId, viewer.teamMemberId),
              inArray(absences.status, ["approved", "rejected"]),
              or(
                isNull(absences.reviewedBy),
                ne(absences.reviewedBy, viewer.teamMemberId),
              ),
              gte(absences.reviewedAt, since),
            ),
          )
          .orderBy(desc(absences.reviewedAt))
          .limit(LIMIT),
    !viewer.features.includes("expenses")
      ? []
      : db
          .select({
            expense: expenses,
            memberName: teamMembers.name,
            reviewerName: reviewers.name,
          })
          .from(expenses)
          .innerJoin(teamMembers, eq(teamMembers.id, expenses.memberId))
          .leftJoin(reviewers, eq(reviewers.id, expenses.reviewedBy))
          .where(
            and(
              eq(expenses.organizationId, orgId),
              eq(expenses.memberId, viewer.teamMemberId),
              inArray(expenses.status, ["approved", "rejected", "reimbursed"]),
              or(
                isNull(expenses.reviewedBy),
                ne(expenses.reviewedBy, viewer.teamMemberId),
              ),
              gte(expenses.reviewedAt, since),
            ),
          )
          .orderBy(desc(expenses.reviewedAt))
          .limit(LIMIT),
  ]);
  const decided = <T extends { status: string; reviewedAt: Date | null }>(
    row: T,
  ) =>
    row.reviewedAt && row.status !== "pending"
      ? { at: row.reviewedAt, event: row.status as AppNotification["event"] }
      : null;
  return [
    ...absenceRows.flatMap(({ absence, memberName, reviewerName }) => {
      const decision = decided(absence);
      return decision
        ? [
            absenceItem(
              absence,
              memberName,
              reviewerName,
              decision.event,
              decision.at,
            ),
          ]
        : [];
    }),
    ...expenseRows.flatMap(({ expense, memberName, reviewerName }) => {
      const decision = decided(expense);
      return decision
        ? [
            expenseItem(
              expense,
              memberName,
              reviewerName,
              decision.event,
              decision.at,
            ),
          ]
        : [];
    }),
  ];
}

/**
 * The viewer's notifications: requests waiting for them (administrators) and
 * decisions on their own requests (everyone), for the features they have.
 */
export async function listNotifications(
  orgId: string,
  viewer: Viewer,
): Promise<NotificationFeed> {
  const [requests, changes, decisions, changeOutcomes, [read]] =
    await Promise.all([
      viewer.isAdmin ? pendingRequests(orgId, viewer) : [],
      viewer.isAdmin ? pendingChanges(orgId, viewer) : [],
      ownDecisions(orgId, viewer),
      changeDecisions(orgId, viewer),
      db
        .select({ seenAt: notificationReads.seenAt })
        .from(notificationReads)
        .where(eq(notificationReads.memberId, viewer.teamMemberId)),
    ]);
  const items = [...requests, ...changes, ...decisions, ...changeOutcomes].sort(
    (left, right) => right.at.localeCompare(left.at),
  );
  return { items, seenAt: read?.seenAt.toISOString() ?? null };
}

/** Marks everything up to now as read for the viewer. */
export async function markNotificationsSeen(
  viewer: Viewer,
): Promise<NotificationsSeenResponse> {
  const seenAt = new Date();
  await db
    .insert(notificationReads)
    .values({ memberId: viewer.teamMemberId, seenAt })
    .onConflictDoUpdate({
      target: notificationReads.memberId,
      set: { seenAt },
    });
  return { seenAt: seenAt.toISOString() };
}
