import { useState } from "react";
import type {
  Expense,
  ExpenseRepayment,
  ExpenseRequestKind,
} from "../../shared/types";
import { formatMoney } from "../org/format";
import {
  Badge,
  Button,
  Field,
  FormActions,
  FormError,
  FormGrid,
  Input,
  Modal,
  Notice,
  Textarea,
} from "./ui";

/**
 * Requests to remove an approved expense or lower a reimbursed one, and what
 * is owed back once such a request is accepted.
 */

/** What is still claimed after amounts owed back. */
export function claimedCents(expense: Expense): number {
  return expense.repayments.reduce(
    (rest, repayment) => rest - repayment.amountCents,
    expense.amountCents,
  );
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
    body: { kind: ExpenseRequestKind; amount?: string; reason: string },
    onError: (message: string) => void,
  ) => void;
}) {
  const [error, setError] = useState("");
  const claimed = formatMoney(claimedCents(expense), expense.currency);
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
        onSubmit={(event) => {
          event.preventDefault();
          setError("");
          const data = new FormData(event.currentTarget);
          onSubmit(
            {
              kind,
              amount:
                kind === "reduce"
                  ? String(data.get("amount") ?? "")
                  : undefined,
              reason: String(data.get("reason") ?? "").trim(),
            },
            setError,
          );
        }}
      >
        <FormGrid>
          <Notice tone="warning">
            {paid
              ? "This expense was paid out. If an administrator accepts, the difference is kept from your next reimbursement in this currency, or you pay it back."
              : "This expense is approved. It stays payable until an administrator accepts your request, which removes it."}
          </Notice>
          {kind === "reduce" && (
            <Field label={`New amount (${expense.currency})`}>
              <Input
                name="amount"
                required
                inputMode="decimal"
                pattern="\d{1,7}([.,]\d{1,2})?"
                placeholder="0.00"
              />
            </Field>
          )}
          <Field label="Reason">
            <Textarea name="reason" required maxLength={500} rows={3} />
          </Field>
          {error && <FormError>{error}</FormError>}
          <FormActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={saving}>
              Send request
            </Button>
          </FormActions>
        </FormGrid>
      </form>
    </Modal>
  );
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
  onDecline: (note: string, onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  return (
    <Modal
      title="Decline request"
      eyebrow="Expenses"
      description={`${formatMoney(expense.amountCents, expense.currency)} · ${expense.changeRequest?.reason ?? ""}`}
      onClose={onCancel}
    >
      <form
        aria-label="Decline request"
        onSubmit={(event) => {
          event.preventDefault();
          setError("");
          onDecline(
            String(new FormData(event.currentTarget).get("note") ?? "").trim(),
            setError,
          );
        }}
      >
        <FormGrid>
          <Field label="Reason">
            <Textarea name="note" required maxLength={500} rows={3} />
          </Field>
          {error && <FormError>{error}</FormError>}
          <FormActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button variant="danger" type="submit" disabled={saving}>
              Decline request
            </Button>
          </FormActions>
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
            <Button size="sm" icon="check" onClick={onAccept}>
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
    <ul aria-label="Owed back" className="m-0 grid gap-1.5 p-0">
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
