import { and, asc, eq, inArray } from "drizzle-orm";
import type {
  Expense,
  ExpenseChangeRequest,
  ExpenseRepayment,
  Viewer,
} from "../../../../shared/types";
import { db, type Executor } from "../../../db/connection";
import {
  expenseChangeRequests,
  expenseRepayments,
  expenses,
  teamMembers,
} from "../../../db/schema";
import { receiptStorage } from "../../../storage";
import { RequestError } from "../../utils/errors";

/** Helpers shared by the expense routes and the change requests on them. */

export type Row = typeof expenses.$inferSelect;
type RepaymentRow = typeof expenseRepayments.$inferSelect;

interface Extras {
  changeRequest: ExpenseChangeRequest | null;
  repayments: ExpenseRepayment[];
}

const noExtras: Extras = { changeRequest: null, repayments: [] };

export function toExpense(row: Row, extras: Extras = noExtras): Expense {
  return {
    id: row.id,
    memberId: row.memberId,
    date: row.date,
    amountCents: row.amountCents,
    currency: row.currency,
    comment: row.comment,
    status: row.status,
    reviewNote: row.reviewNote,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    receipt:
      row.receiptKey && row.receiptName && row.receiptType && row.receiptSize
        ? {
            name: row.receiptName,
            type: row.receiptType,
            size: row.receiptSize,
          }
        : null,
    createdAt: row.createdAt.toISOString(),
    changeRequest: extras.changeRequest,
    repayments: extras.repayments,
  };
}

function toRepayment(row: RepaymentRow): ExpenseRepayment {
  return {
    id: row.id,
    amountCents: row.amountCents,
    currency: row.currency,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    settledCents: row.settledCents,
    repaidAt: row.repaidAt?.toISOString() ?? null,
  };
}

/** The expenses with their pending change request and repayments. */
export async function withExtras(
  executor: Executor,
  rows: Row[],
): Promise<Expense[]> {
  const ids = rows.map((row) => row.id);
  if (!ids.length) return [];
  const [requests, repayments] = await Promise.all([
    executor
      .select()
      .from(expenseChangeRequests)
      .where(
        and(
          inArray(expenseChangeRequests.expenseId, ids),
          eq(expenseChangeRequests.status, "pending"),
        ),
      ),
    executor
      .select()
      .from(expenseRepayments)
      .where(inArray(expenseRepayments.expenseId, ids))
      .orderBy(asc(expenseRepayments.createdAt)),
  ]);
  return rows.map((row) => {
    const request = requests.find(
      (candidate) => candidate.expenseId === row.id,
    );
    return toExpense(row, {
      changeRequest: request
        ? {
            id: request.id,
            kind: request.kind,
            amountCents: request.amountCents,
            reason: request.reason,
            createdAt: request.createdAt.toISOString(),
          }
        : null,
      repayments: repayments
        .filter((repayment) => repayment.expenseId === row.id)
        .map(toRepayment),
    });
  });
}

export async function oneWithExtras(
  executor: Executor,
  row: Row,
): Promise<Expense> {
  const [expense] = await withExtras(executor, [row]);
  return expense ?? toExpense(row);
}

/** What is still claimed after repayments: what a lower amount is measured against. */
export async function effectiveCents(
  executor: Executor,
  row: Row,
): Promise<number> {
  const repayments = await executor
    .select({ amountCents: expenseRepayments.amountCents })
    .from(expenseRepayments)
    .where(eq(expenseRepayments.expenseId, row.id));
  return repayments.reduce((rest, r) => rest - r.amountCents, row.amountCents);
}

export async function hasRepayments(
  executor: Executor,
  expenseId: string,
): Promise<boolean> {
  const [row] = await executor
    .select({ id: expenseRepayments.id })
    .from(expenseRepayments)
    .where(eq(expenseRepayments.expenseId, expenseId))
    .limit(1);
  return Boolean(row);
}

export function formatMoney(cents: number, currency: string): string {
  return `${currency} ${(cents / 100).toFixed(2)}`;
}

export function label(
  expense: Pick<Row, "amountCents" | "currency" | "date">,
  name: string,
) {
  return `expense of ${formatMoney(expense.amountCents, expense.currency)} for ${name} on ${expense.date}`;
}

export async function memberName(
  orgId: string,
  memberId: string,
): Promise<string> {
  const [member] = await db
    .select({ name: teamMembers.name })
    .from(teamMembers)
    .where(
      and(eq(teamMembers.id, memberId), eq(teamMembers.organizationId, orgId)),
    );
  if (!member) throw new RequestError(404, "Team member not found.");
  return member.name;
}

export async function findRow(orgId: string, id: string): Promise<Row> {
  const [row] = await db
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.organizationId, orgId)));
  if (!row) throw new RequestError(404, "Expense not found.");
  return row;
}

/**
 * Re-reads the expense inside a write transaction and locks it, so status checks
 * and the write see the same row even when a review runs at the same time.
 */
export async function lockRow(
  tx: Executor,
  orgId: string,
  id: string,
): Promise<Row> {
  const [row] = await tx
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.organizationId, orgId)))
    .for("update");
  if (!row) throw new RequestError(404, "Expense not found.");
  return row;
}

export const inOrg = (orgId: string, id: string) =>
  and(eq(expenses.id, id), eq(expenses.organizationId, orgId));

export function canSee(viewer: Viewer, row: Pick<Row, "memberId">): boolean {
  return viewer.isAdmin || row.memberId === viewer.teamMemberId;
}

/** Best effort: a leftover object is harmless, a failed request is not. */
export async function removeObject(key: string | null): Promise<void> {
  if (!key) return;
  try {
    await receiptStorage()?.delete(key);
  } catch (error) {
    console.error("Unable to delete receipt", key, error);
  }
}
