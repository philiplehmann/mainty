import { useState } from "react";
import type {
  ExpenseChangeRequest,
  ExpenseDecision,
} from "../../shared/api/expenses";
import { claimedCents } from "../../shared/currency";
import type {
  Expense,
  ExpenseRepayment,
  ExpenseRequestKind,
} from "../../shared/types";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { formatMoney } from "../org/format";
import { Badge, Button, FormActions, FormGrid, Modal, Notice } from "./ui";

/**
 * Requests to remove an approved expense or lower a reimbursed one, and what
 * is owed back once such a request is accepted.
 */

interface ChangeRequestFormValues {
  amount: string;
  reason: string;
}

function changeRequestFromForm(
  kind: ExpenseRequestKind,
  values: ChangeRequestFormValues,
): ExpenseChangeRequest {
  return {
    kind,
    amount: kind === "reduce" ? values.amount.trim() : undefined,
    reason: values.reason.trim(),
  };
}

/** The dialog a person fills in to ask for a removal or a lower amount. */
export function ChangeRequestDialog({
  expense,
  kind,
  saving,
  onCancel,
  onSubmit,
}: {
  expense: Expense;
  kind: ExpenseRequestKind;
  saving: boolean;
  onCancel: () => void;
  onSubmit: (
    body: ExpenseChangeRequest,
    onError: (message: string) => void,
  ) => void;
}) {
  const [error, setError] = useState("");
  const form = useAppForm({
    defaultValues: { amount: "", reason: "" } as ChangeRequestFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.ExpenseModel.changeRequest,
        (values: ChangeRequestFormValues) =>
          changeRequestFromForm(kind, values),
        {
          check: (values) => ({
            amount:
              kind === "reduce" && !values.amount.trim()
                ? "Enter the lower amount you're asking for."
                : undefined,
          }),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onSubmit(changeRequestFromForm(kind, value), setError);
    },
  });
  const claimed = formatMoney(
    claimedCents(expense.amountCents, expense.repayments),
    expense.currency,
  );
  const paid = expense.status === "reimbursed";
  return (
    <Modal
      title={kind === "remove" ? "Request removal" : "Request a lower amount"}
      eyebrow="Expenses"
      description={`${claimed} · ${expense.comment}`}
      onClose={onCancel}
    >
      <form
        aria-label={
          kind === "remove" ? "Request removal" : "Request a lower amount"
        }
        data-testid={`expense-request-${kind}-form`}
        noValidate
        onSubmit={submitForm(form)}
      >
        <FormGrid>
          <Notice tone="warning">
            {paid
              ? "This expense was paid out. If an administrator accepts, the difference is kept from your next reimbursement in this currency, or you pay it back."
              : "This expense is approved. It stays payable until an administrator accepts your request, which removes it."}
          </Notice>
          {kind === "reduce" && (
            <form.AppField name="amount">
              {(field) => (
                <field.TextField
                  label={`New amount (${expense.currency})`}
                  inputMode="decimal"
                  placeholder="0.00"
                  testId="expense-request-amount"
                />
              )}
            </form.AppField>
          )}
          <form.AppField name="reason">
            {(field) => (
              <field.TextareaField
                label="Reason"
                rows={3}
                testId="expense-request-reason"
              />
            )}
          </form.AppField>
          <form.AppForm>
            <form.FormErrors error={error} />
            <FormActions>
              <Button onClick={onCancel}>Cancel</Button>
              <form.SubmitButton
                disabled={saving}
                testId="expense-request-send"
              >
                Send request
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}

function declineFromForm(values: { note: string }): ExpenseDecision {
  return { accept: false, note: values.note.trim() };
}

/** An administrator declines a request, saying why. */
export function DeclineRequestDialog({
  expense,
  saving,
  onCancel,
  onDecline,
}: {
  expense: Expense;
  saving: boolean;
  onCancel: () => void;
  onDecline: (
    decision: ExpenseDecision,
    onError: (message: string) => void,
  ) => void;
}) {
  const [error, setError] = useState("");
  const form = useAppForm({
    defaultValues: { note: "" },
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.ExpenseModel.decision,
        declineFromForm,
        {
          check: (values) => ({
            note: values.note.trim()
              ? undefined
              : "Say why the request is declined.",
          }),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onDecline(declineFromForm(value), setError);
    },
  });
  return (
    <Modal
      title="Decline request"
      eyebrow="Expenses"
      description={`${formatMoney(expense.amountCents, expense.currency)} · ${expense.changeRequest?.reason ?? ""}`}
      onClose={onCancel}
    >
      <form aria-label="Decline request" noValidate onSubmit={submitForm(form)}>
        <FormGrid>
          <form.AppField name="note">
            {(field) => <field.TextareaField label="Reason" rows={3} />}
          </form.AppField>
          <form.AppForm>
            <form.FormErrors error={error} />
            <FormActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button variant="danger" type="submit" disabled={saving}>
                Decline request
              </Button>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}

/** "Removal requested: …" with the actions the viewer may take on it. */
export function PendingRequest({
  expense,
  canDecide,
  canWithdraw,
  onAccept,
  onDecline,
  onWithdraw,
}: {
  expense: Expense;
  canDecide: boolean;
  canWithdraw: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onWithdraw: () => void;
}) {
  const request = expense.changeRequest;
  if (!request) return null;
  const what =
    request.kind === "remove"
      ? "Removal requested"
      : `Lower amount of ${formatMoney(request.amountCents ?? 0, expense.currency)} requested`;
  return (
    <div className="grid gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
      <span>
        <strong>{what}:</strong> {request.reason}
      </span>
      <span className="flex flex-wrap gap-2">
        {canDecide && (
          <>
            <Button
              size="sm"
              icon="check"
              data-testid="expense-request-accept"
              onClick={onAccept}
            >
              Accept request
            </Button>
            <Button size="sm" variant="danger" onClick={onDecline}>
              Decline…
            </Button>
          </>
        )}
        {canWithdraw && (
          <Button size="sm" variant="ghost" onClick={onWithdraw}>
            Withdraw request
          </Button>
        )}
      </span>
    </div>
  );
}

function repaymentState(repayment: ExpenseRepayment): {
  label: string;
  tone: "amber" | "green";
} {
  const open = repayment.amountCents - repayment.settledCents;
  if (open <= 0)
    return {
      label: repayment.repaidAt ? "Paid back" : "Offset",
      tone: "green",
    };
  return {
    label: repayment.settledCents
      ? `${formatMoney(open, repayment.currency)} still open`
      : "Open",
    tone: "amber",
  };
}

/** Amounts owed back on a reimbursed expense, and whether they're settled. */
export function Repayments({
  expense,
  canSettle,
  onRepaid,
}: {
  expense: Expense;
  canSettle: boolean;
  onRepaid: (repayment: ExpenseRepayment) => void;
}) {
  if (!expense.repayments.length) return null;
  return (
    <ul
      aria-label="Owed back"
      data-testid="expense-repayments"
      className="m-0 grid gap-1.5 p-0"
    >
      {expense.repayments.map((repayment) => {
        const state = repaymentState(repayment);
        return (
          <li
            key={repayment.id}
            className="flex list-none flex-wrap items-center gap-2 text-[11px] text-slate-700"
          >
            <span className="font-semibold">
              {formatMoney(repayment.amountCents, repayment.currency)} owed back
            </span>
            <Badge tone={state.tone}>{state.label}</Badge>
            <span className="min-w-0 flex-1 text-stone-500">
              {repayment.reason}
            </span>
            {canSettle && repayment.settledCents < repayment.amountCents && (
              <Button
                size="sm"
                variant="ghost"
                data-testid="expense-repayment-repaid"
                onClick={() => onRepaid(repayment)}
              >
                Mark repaid
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
