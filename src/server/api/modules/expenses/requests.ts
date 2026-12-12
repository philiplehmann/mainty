import { and, asc, eq, gte, lt, lte, sql } from "drizzle-orm";
import type {
  ExpenseDecision,
  ExpenseDecisionResponse,
} from "../../../../shared/api/expenses";
import { moneyText, parseAmountCents } from "../../../../shared/currency";
import { requestableKinds } from "../../../../shared/expenses";
import type {
  Expense,
  ExpenseRequestKind,
  Viewer,
} from "../../../../shared/types";
import { actorOf, recordAudit } from "../../../db/audit";
import { db, type Executor } from "../../../db/connection";
import {
  expenseChangeRequests,
  expenseRepayments,
  expenses,
} from "../../../db/schema";
import { releaseFiles, removeObjects } from "../../../files";
import type { RepaymentLine } from "../../../reports/common";
import { RequestError } from "../../utils/errors";
import {
  canSee,
  effectiveCents,
  inOrg,
  label,
  lockRow,
  memberName,
  oneWithExtras,
  type Row,
} from "./rows";

/**
 * Requests to remove an approved expense or lower a reimbursed one, and the
 * repayments accepting them creates.
 *
 * - An approved, unpaid expense: accepting a removal deletes it.
 * - A reimbursed expense: accepting a removal or a lower amount records what
 *   the person owes back (`expense_repayments`). It is offset against their
 *   next reimbursements in that currency (see `offsetRepayments`) or marked
 *   repaid by an administrator, and accounting exports reverse it.
 */

type RequestRow = typeof expenseChangeRequests.$inferSelect;

const kindWords: Record<ExpenseRequestKind, string> = {
  remove: "remove",
  reduce: "lower",
};

function parseAmount(value: string | undefined): number {
  const cents = value ? parseAmountCents(value) : Number.NaN;
  if (!Number.isInteger(cents) || cents < 1)
    throw new RequestError(400, "Enter the lower amount you're asking for.");
  return cents;
}

function cleanReason(text: string): string {
  const reason = text.trim();
  if (!reason || reason.length > 500)
    throw new RequestError(400, "Say why in up to 500 characters.");
  return reason;
}

async function findRequest(
  tx: Executor,
  orgId: string,
  expenseId: string,
  requestId: string,
): Promise<RequestRow> {
  const [request] = await tx
    .select()
    .from(expenseChangeRequests)
    .where(
      and(
        eq(expenseChangeRequests.id, requestId),
        eq(expenseChangeRequests.organizationId, orgId),
        eq(expenseChangeRequests.expenseId, expenseId),
      ),
    )
    .for("update");
  if (!request) throw new RequestError(404, "Request not found.");
  return request;
}

/**
 * Asks to remove an approved or reimbursed expense, or to lower a reimbursed
 * one. The owner asks; administrators may ask on their behalf.
 */
export async function requestChange(
  orgId: string,
  viewer: Viewer,
  expenseId: string,
  body: { kind: ExpenseRequestKind; amount?: string; reason: string },
): Promise<Expense> {
  const reason = cleanReason(body.reason);
  const requested =
    body.kind === "reduce" ? parseAmount(body.amount) : undefined;
  return db.transaction(async (tx) => {
    const expense = await lockRow(tx, orgId, expenseId);
    if (!canSee(viewer, expense))
      throw new RequestError(404, "Expense not found.");
    const kinds = requestableKinds(expense.status);
    if (!kinds.length)
      throw new RequestError(
        409,
        "This expense isn't approved: change or remove it directly.",
      );
    if (!kinds.includes(body.kind))
      throw new RequestError(
        409,
        "This expense isn't paid yet: edit it instead, and it goes back for approval.",
      );
    const rest = await effectiveCents(tx, expense);
    if (rest <= 0)
      throw new RequestError(409, "Nothing is left to claim on this expense.");
    if (requested !== undefined && requested >= rest)
      throw new RequestError(
        400,
        `Ask for less than ${moneyText(rest, expense.currency)}. To claim more, submit another expense.`,
      );
    const [open] = await tx
      .select({ id: expenseChangeRequests.id })
      .from(expenseChangeRequests)
      .where(
        and(
          eq(expenseChangeRequests.expenseId, expenseId),
          eq(expenseChangeRequests.status, "pending"),
        ),
      );
    if (open)
      throw new RequestError(
        409,
        "A request for this expense is already waiting for a decision.",
      );
    const id = `expense-request-${crypto.randomUUID()}`;
    await tx.insert(expenseChangeRequests).values({
      id,
      organizationId: orgId,
      expenseId,
      memberId: expense.memberId,
      kind: body.kind,
      amountCents: requested ?? null,
      reason,
      expenseDate: expense.date,
      expenseAmountCents: expense.amountCents,
      currency: expense.currency,
      comment: expense.comment,
    });
    const name = await memberName(orgId, expense.memberId);
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "expense.change-requested",
        entityType: "expense",
        entityId: expenseId,
        summary: `Asked to ${kindWords[body.kind]} the ${label(expense, name)}${
          requested === undefined
            ? ""
            : ` to ${moneyText(requested, expense.currency)}`
        }: ${reason}`,
        changes: {
          after: { kind: body.kind, amountCents: requested ?? null, reason },
        },
      },
    ]);
    return oneWithExtras(tx, expense);
  });
}

/** Takes back a request that is still waiting. */
export async function withdrawRequest(
  orgId: string,
  viewer: Viewer,
  expenseId: string,
  requestId: string,
): Promise<Expense> {
  return db.transaction(async (tx) => {
    const expense = await lockRow(tx, orgId, expenseId);
    if (!canSee(viewer, expense))
      throw new RequestError(404, "Expense not found.");
    const request = await findRequest(tx, orgId, expenseId, requestId);
    if (request.status !== "pending")
      throw new RequestError(409, "This request has already been decided.");
    await tx
      .delete(expenseChangeRequests)
      .where(eq(expenseChangeRequests.id, request.id));
    const name = await memberName(orgId, expense.memberId);
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "expense.change-withdrawn",
        entityType: "expense",
        entityId: expenseId,
        summary: `Withdrew the request to ${kindWords[request.kind]} the ${label(expense, name)}`,
        changes: { before: { kind: request.kind, reason: request.reason } },
      },
    ]);
    return oneWithExtras(tx, expense);
  });
}

/**
 * Accepts or declines a request. Returns the expense as it is afterwards, or
 * null when accepting removed it.
 */
export async function decideRequest(
  orgId: string,
  viewer: Viewer,
  expenseId: string,
  requestId: string,
  decision: ExpenseDecision,
): Promise<ExpenseDecisionResponse> {
  const note = decision.note.trim();
  if (note.length > 500)
    throw new RequestError(400, "Keep the note to 500 characters.");
  if (!decision.accept && !note)
    throw new RequestError(400, "Say why the request is declined.");
  let removedKeys: string[] = [];
  const result = await db.transaction(async (tx) => {
    const expense = await lockRow(tx, orgId, expenseId);
    const request = await findRequest(tx, orgId, expenseId, requestId);
    if (request.status !== "pending")
      throw new RequestError(409, "This request has already been decided.");
    const name = await memberName(orgId, expense.memberId);
    const decided = {
      decisionNote: note,
      decidedBy: viewer.teamMemberId,
      decidedAt: new Date(),
    };
    const what = `the request to ${kindWords[request.kind]} the ${label(expense, name)}`;
    if (!decision.accept) {
      await tx
        .update(expenseChangeRequests)
        .set({ status: "declined", ...decided })
        .where(eq(expenseChangeRequests.id, request.id));
      await recordAudit(tx, orgId, actorOf(viewer), [
        {
          action: "expense.change-declined",
          entityType: "expense",
          entityId: expenseId,
          summary: `Declined ${what}: ${note}`,
          changes: { status: { from: "pending", to: "declined" } },
        },
      ]);
      return { expense: await oneWithExtras(tx, expense) };
    }

    await tx
      .update(expenseChangeRequests)
      .set({ status: "accepted", ...decided })
      .where(eq(expenseChangeRequests.id, request.id));

    if (expense.status !== "reimbursed") {
      // Nothing was paid out: the expense simply changes.
      if (request.kind === "remove") {
        await tx.delete(expenses).where(inOrg(orgId, expenseId));
        // The receipt goes with it, once this commits.
        removedKeys = await releaseFiles(tx, [expense.receiptFileId]);
        await recordAudit(tx, orgId, actorOf(viewer), [
          {
            action: "expense.deleted",
            entityType: "expense",
            entityId: expenseId,
            summary: `Accepted ${what}, and removed it`,
            changes: {
              before: {
                date: expense.date,
                amountCents: expense.amountCents,
                currency: expense.currency,
                comment: expense.comment,
                status: expense.status,
              },
            },
          },
        ]);
        return { expense: null };
      }
      const amountCents = request.amountCents ?? expense.amountCents;
      const [updated] = await tx
        .update(expenses)
        .set({ amountCents })
        .where(inOrg(orgId, expenseId))
        .returning();
      await recordAudit(tx, orgId, actorOf(viewer), [
        {
          action: "expense.change-accepted",
          entityType: "expense",
          entityId: expenseId,
          summary: `Accepted ${what}`,
          changes: {
            amountCents: { from: expense.amountCents, to: amountCents },
          },
        },
      ]);
      return { expense: await oneWithExtras(tx, updated as Row) };
    }

    // Paid out already: the difference is owed back.
    const rest = await effectiveCents(tx, expense);
    const owed =
      request.kind === "remove" ? rest : rest - (request.amountCents ?? rest);
    if (owed <= 0)
      throw new RequestError(
        409,
        "Nothing is owed back any more; decline the request instead.",
      );
    await tx.insert(expenseRepayments).values({
      id: `repayment-${crypto.randomUUID()}`,
      organizationId: orgId,
      expenseId,
      memberId: expense.memberId,
      requestId: request.id,
      amountCents: owed,
      currency: expense.currency,
      reason: request.reason,
    });
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "expense.change-accepted",
        entityType: "expense",
        entityId: expenseId,
        summary: `Accepted ${what}; ${name} owes back ${moneyText(owed, expense.currency)}`,
        changes: { owedBack: { from: 0, to: owed } },
      },
    ]);
    return { expense: await oneWithExtras(tx, expense) };
  });
  await removeObjects(removedKeys);
  return result;
}

/** Records that the rest of a repayment was paid back outside the app. */
export async function markRepaid(
  orgId: string,
  viewer: Viewer,
  expenseId: string,
  repaymentId: string,
): Promise<Expense> {
  return db.transaction(async (tx) => {
    const expense = await lockRow(tx, orgId, expenseId);
    const [repayment] = await tx
      .select()
      .from(expenseRepayments)
      .where(
        and(
          eq(expenseRepayments.id, repaymentId),
          eq(expenseRepayments.expenseId, expenseId),
          eq(expenseRepayments.organizationId, orgId),
        ),
      )
      .for("update");
    if (!repayment) throw new RequestError(404, "Repayment not found.");
    const open = repayment.amountCents - repayment.settledCents;
    if (open <= 0)
      throw new RequestError(409, "This repayment is already settled.");
    await tx
      .update(expenseRepayments)
      .set({
        settledCents: repayment.amountCents,
        repaidAt: new Date(),
        repaidBy: viewer.teamMemberId,
      })
      .where(eq(expenseRepayments.id, repayment.id));
    const name = await memberName(orgId, expense.memberId);
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "expense.repaid",
        entityType: "expense",
        entityId: expenseId,
        summary: `Recorded that ${name} paid back ${moneyText(open, repayment.currency)} on the ${label(expense, name)}`,
        changes: {
          settledCents: {
            from: repayment.settledCents,
            to: repayment.amountCents,
          },
        },
      },
    ]);
    return oneWithExtras(tx, expense);
  });
}

/**
 * Settles what the expense's owner owes back in its currency, oldest first,
 * out of the amount just reimbursed: the payment file already subtracted it.
 */
export async function offsetRepayments(
  tx: Executor,
  orgId: string,
  viewer: Viewer,
  paid: Row,
): Promise<void> {
  const open = await tx
    .select()
    .from(expenseRepayments)
    .where(
      and(
        eq(expenseRepayments.organizationId, orgId),
        eq(expenseRepayments.memberId, paid.memberId),
        eq(expenseRepayments.currency, paid.currency),
        lt(expenseRepayments.settledCents, expenseRepayments.amountCents),
      ),
    )
    .orderBy(asc(expenseRepayments.createdAt))
    .for("update");
  let available = paid.amountCents;
  let offset = 0;
  for (const repayment of open) {
    if (available <= 0) break;
    const take = Math.min(
      available,
      repayment.amountCents - repayment.settledCents,
    );
    await tx
      .update(expenseRepayments)
      .set({ settledCents: repayment.settledCents + take })
      .where(eq(expenseRepayments.id, repayment.id));
    available -= take;
    offset += take;
  }
  if (!offset) return;
  const name = await memberName(orgId, paid.memberId);
  await recordAudit(tx, orgId, actorOf(viewer), [
    {
      action: "expense.offset",
      entityType: "expense",
      entityId: paid.id,
      summary: `Kept ${moneyText(offset, paid.currency)} that ${name} owed back from the ${label(paid, name)}`,
      changes: { offsetCents: { from: 0, to: offset } },
    },
  ]);
}

/** What each person still owes back, by `memberId|currency`, for payment files. */
export async function owedBack(orgId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({
      memberId: expenseRepayments.memberId,
      currency: expenseRepayments.currency,
      cents: sql<number>`sum(${expenseRepayments.amountCents} - ${expenseRepayments.settledCents})::int`,
    })
    .from(expenseRepayments)
    .where(eq(expenseRepayments.organizationId, orgId))
    .groupBy(expenseRepayments.memberId, expenseRepayments.currency);
  return new Map(
    rows
      .filter((row) => row.cents > 0)
      .map((row) => [`${row.memberId}|${row.currency}`, row.cents]),
  );
}

/** Repayments for accounting exports, dated when they were accepted. */
export async function repaymentLines(
  orgId: string,
  members: Map<string, string>,
  filter: { memberId?: string; from?: string; to?: string },
): Promise<RepaymentLine[]> {
  const day = sql<string>`(${expenseRepayments.createdAt} AT TIME ZONE 'UTC')::date::text`;
  const rows = await db
    .select({ repayment: expenseRepayments, date: day })
    .from(expenseRepayments)
    .where(
      and(
        eq(expenseRepayments.organizationId, orgId),
        filter.memberId
          ? eq(expenseRepayments.memberId, filter.memberId)
          : undefined,
        filter.from ? gte(day, filter.from) : undefined,
        filter.to ? lte(day, filter.to) : undefined,
      ),
    )
    .orderBy(asc(expenseRepayments.createdAt));
  return rows.map(({ repayment, date }) => ({
    id: repayment.id,
    expenseId: repayment.expenseId,
    date,
    memberId: repayment.memberId,
    member: members.get(repayment.memberId) ?? "",
    reason: repayment.reason,
    amountCents: repayment.amountCents,
    currency: repayment.currency,
  }));
}
