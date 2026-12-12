import { claimedCents } from "../../../shared/currency";
import {
  canChangeExpense,
  canRemoveExpense,
  requestableKinds,
} from "../../../shared/expenses";
import { canManageMember } from "../../../shared/permissions";
import type {
  Expense,
  ExpenseRequestKind,
  ExpenseStatus,
  MaintenanceState,
  Viewer,
} from "../../../shared/types";
import { PendingRequest, Repayments } from "../../components/expense-requests";
import { Button } from "../../components/ui";
import {
  decideExpenseRequest,
  deleteExpense,
  fileUrl,
  markRepaymentRepaid,
  reviewExpense,
  withdrawExpenseRequest,
} from "../../lib/api";
import type { useAction } from "../../lib/use-action";
import { plainName } from "../../org/format";
import { ExpenseCard } from "./ExpenseCard";

const reviewMessages: Record<ExpenseStatus, string> = {
  pending: "Expense set back to pending.",
  approved: "Expense approved.",
  rejected: "Expense rejected.",
  reimbursed: "Expense marked as reimbursed.",
};

/** One expense's card, wired to the page's actions and dialogs. */
export function ExpenseItem({
  org,
  viewer,
  state,
  expense,
  preview,
  act,
  onEdit,
  onReject,
  onAsk,
  onDecline,
}: {
  org: string;
  viewer: Viewer;
  state: MaintenanceState;
  expense: Expense;
  /** "≈ CHF 10.00" for an expense in another currency. */
  preview: string | null;
  act: ReturnType<typeof useAction>["act"];
  onEdit: () => void;
  onReject: () => void;
  onAsk: (kind: ExpenseRequestKind) => void;
  onDecline: () => void;
}) {
  /** What the viewer may ask for: approved ones removed, paid ones also lowered. */
  function requestKinds(expense: Expense): ExpenseRequestKind[] {
    if (
      expense.changeRequest ||
      claimedCents(expense.amountCents, expense.repayments) <= 0 ||
      !canManageMember(viewer, expense.memberId)
    )
      return [];
    // Administrators remove an unpaid expense directly.
    if (viewer.isAdmin && expense.status === "approved") return [];
    return requestableKinds(expense.status);
  }

  return (
    <ExpenseCard
      expense={expense}
      preview={preview}
      name={plainName(state, expense.memberId)}
      showName={viewer.isAdmin}
      receiptHref={
        // Receipts need the viewer's own expenses feature, which
        // administrators may lack while reviewing others.
        viewer.ownFeatures.includes("expenses")
          ? fileUrl(org, expense.receipt?.fileId)
          : null
      }
      canChange={canChangeExpense(viewer, expense)}
      canRemove={canRemoveExpense(viewer, expense)}
      canReview={viewer.isAdmin}
      onEdit={() => onEdit()}
      onRemove={() => {
        if (!window.confirm("Remove this expense and its receipt?")) return;
        void act(() => deleteExpense(org, expense.id), "Expense removed.");
      }}
      details={
        <>
          <PendingRequest
            expense={expense}
            canDecide={viewer.isAdmin}
            canWithdraw={
              expense.memberId === viewer.teamMemberId || viewer.isAdmin
            }
            onAccept={() => {
              const request = expense.changeRequest;
              if (!request) return;
              void act(
                () =>
                  decideExpenseRequest(org, expense.id, request.id, {
                    accept: true,
                    note: "",
                  }),
                "Request accepted.",
              );
            }}
            onDecline={() => onDecline()}
            onWithdraw={() => {
              const request = expense.changeRequest;
              if (!request) return;
              void act(
                () => withdrawExpenseRequest(org, expense.id, request.id),
                "Request withdrawn.",
              );
            }}
          />
          <Repayments
            expense={expense}
            canSettle={viewer.isAdmin}
            onRepaid={(repayment) =>
              void act(
                () => markRepaymentRepaid(org, expense.id, repayment.id),
                "Marked as paid back.",
              )
            }
          />
        </>
      }
      requestActions={requestKinds(expense).map((kind) => (
        <Button
          key={kind}
          size="sm"
          variant="ghost"
          data-testid={`expense-request-${kind}`}
          onClick={() => onAsk(kind)}
        >
          {kind === "remove" ? "Request removal…" : "Request lower amount…"}
        </Button>
      ))}
      onReview={(status) =>
        status === "rejected"
          ? onReject()
          : void act(
              () =>
                reviewExpense(org, expense.id, {
                  status,
                  note: "",
                }),
              reviewMessages[status],
            )
      }
    />
  );
}
