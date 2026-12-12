import type { ReactNode } from "react";
import { canReviewTo, expenseStatusLabels } from "../../../shared/expenses";
import type { Expense, ExpenseStatus } from "../../../shared/types";
import {
  Badge,
  Button,
  Card,
  CardFooter,
  CardHeader,
  formatDate,
  IconButton,
  type Tone,
} from "../../components/ui";
import { formatMoney } from "../../org/format";
import { previewNote } from "./preview";

const statusTone: Record<ExpenseStatus, Tone> = {
  pending: "amber",
  approved: "blue",
  rejected: "red",
  reimbursed: "green",
};

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function ExpenseCard({
  expense,
  preview,
  name,
  showName,
  receiptHref,
  canChange,
  canRemove,
  canReview,
  onEdit,
  onRemove,
  onReview,
  details,
  requestActions,
}: {
  expense: Expense;
  /** "≈ CHF 10.00" for an expense in another currency. */
  preview: string | null;
  name: string;
  showName: boolean;
  /** Null when there is no receipt, or the viewer may not open it. */
  receiptHref: string | null;
  canChange: boolean;
  /** Team members can withdraw an expense only until it is approved. */
  canRemove: boolean;
  canReview: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onReview: (status: ExpenseStatus) => void;
  /** A pending request and amounts owed back. */
  details?: ReactNode;
  /** Buttons for asking to remove or lower the expense. */
  requestActions?: ReactNode;
}) {
  const { status } = expense;
  return (
    <Card
      as="article"
      aria-label={`${name} · ${formatMoney(expense.amountCents, expense.currency)} · ${expense.date}`}
      // Keyed by the comment, which tests choose and keep unique.
      testId={`expense-card-${expense.comment}`}
      tone={status === "pending" ? "attention" : "default"}
    >
      <CardHeader
        title={formatMoney(expense.amountCents, expense.currency)}
        badges={
          <Badge tone={statusTone[status]}>{expenseStatusLabels[status]}</Badge>
        }
        actions={
          canChange && (
            <>
              <IconButton
                icon="edit"
                label="Edit expense"
                onClick={onEdit}
                testId="expense-edit"
              />
              {canRemove && (
                <IconButton
                  icon="trash"
                  label="Remove expense"
                  danger
                  onClick={onRemove}
                  testId="expense-remove"
                />
              )}
            </>
          )
        }
      >
        <span className="text-[11px]">
          {formatDate(expense.date, {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
          {showName && ` · ${name}`}
        </span>
        {preview && (
          <span className="text-[11px] text-stone-500" title={previewNote}>
            {preview} (preview)
          </span>
        )}
        <span className="whitespace-pre-line text-slate-700">
          {expense.comment}
        </span>
        {expense.reviewNote && (
          <span className="text-[11px] font-semibold text-red-700">
            {expense.reviewNote}
          </span>
        )}
        {expense.receipt && receiptHref ? (
          <a
            href={receiptHref}
            data-testid="expense-receipt-link"
            target="_blank"
            rel="noreferrer"
            className="text-[11px] font-semibold text-emerald-800 underline"
          >
            Receipt: {expense.receipt.name} ({formatBytes(expense.receipt.size)}
            )
          </a>
        ) : expense.receipt ? (
          <span className="text-[11px] text-stone-500">
            Receipt: {expense.receipt.name} (expenses are turned off for you, so
            you can't open it)
          </span>
        ) : (
          <span className="text-[11px] text-amber-700">No receipt</span>
        )}
        {details}
      </CardHeader>
      {(canReview || requestActions) && (
        <CardFooter>
          {requestActions}
          {canReview && canReviewTo(status, "approved") && (
            <Button
              size="sm"
              icon="check"
              data-testid="expense-approve"
              onClick={() => onReview("approved")}
            >
              Approve
            </Button>
          )}
          {canReview && canReviewTo(status, "reimbursed") && (
            <Button
              size="sm"
              variant="primary"
              data-testid="expense-reimburse"
              onClick={() => onReview("reimbursed")}
            >
              Mark reimbursed
            </Button>
          )}
          {canReview && canReviewTo(status, "rejected") && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => onReview("rejected")}
            >
              Reject…
            </Button>
          )}
          {canReview && canReviewTo(status, "pending") && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onReview("pending")}
            >
              Reset to pending
            </Button>
          )}
        </CardFooter>
      )}
    </Card>
  );
}
