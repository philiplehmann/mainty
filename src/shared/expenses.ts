import { canManageMember, type Requester } from "./permissions";
import type { Expense, ExpenseRequestKind, ExpenseStatus } from "./types";

/** The rules for expenses, used by the API and by the expenses page. */

export const expenseStatusLabels: Record<ExpenseStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  reimbursed: "Reimbursed",
};

export const reportFormats = [
  "xlsx",
  "pdf",
  "csv",
  "pain001",
  "datev",
  "xbrl-gl",
  "journal",
] as const;
export type ReportFormat = (typeof reportFormats)[number];

/** Payment and accounting files: administrators only, need finance settings. */
export const financeFormats: ReadonlySet<ReportFormat> = new Set([
  "pain001",
  "datev",
  "xbrl-gl",
  "journal",
]);

type Owned = Pick<Expense, "memberId" | "status">;

/**
 * Owners may change an expense until it is reimbursed (changing an approved
 * one asks for approval again); administrators always.
 */
export function canChangeExpense(viewer: Requester, expense: Owned): boolean {
  return (
    canManageMember(viewer, expense.memberId) &&
    (viewer.isAdmin || expense.status !== "reimbursed")
  );
}

/** Owners may withdraw an expense until it is approved; administrators always. */
export function canRemoveExpense(viewer: Requester, expense: Owned): boolean {
  return (
    canManageMember(viewer, expense.memberId) &&
    (viewer.isAdmin ||
      expense.status === "pending" ||
      expense.status === "rejected")
  );
}

/**
 * What may be asked of an expense in this status: an approved one removed, a
 * reimbursed one also lowered. Others are changed or removed directly.
 */
export function requestableKinds(status: ExpenseStatus): ExpenseRequestKind[] {
  if (status === "reimbursed") return ["remove", "reduce"];
  if (status === "approved") return ["remove"];
  return [];
}

/**
 * The review steps an expense may take: pending → approved or rejected,
 * approved → reimbursed, a rejection can be reconsidered, and any decision can
 * be reset to pending.
 */
const reviewSteps: Record<ExpenseStatus, readonly ExpenseStatus[]> = {
  pending: ["approved", "rejected"],
  approved: ["reimbursed", "rejected", "pending"],
  rejected: ["approved", "pending"],
  reimbursed: ["pending"],
};

/** Whether a reviewer may move an expense to `to`; see `reviewSteps`. */
export function canReviewTo(from: ExpenseStatus, to: ExpenseStatus): boolean {
  return reviewSteps[from].includes(to);
}
