/**
 * A double-entry journal as CSV: one posting per approved expense with debit
 * and credit account, and a reversing posting per amount owed back. Swiss
 * accounting software (bexio, Abacus, Banana) has no shared import format, but
 * each can map these columns in its import.
 */
import { csv } from "../../shared/csv";
import {
  amount,
  bookkeeping,
  documentNumber,
  type ExpenseReport,
  type FinanceContext,
} from "./common";

export function journal(
  report: ExpenseReport,
  finance: FinanceContext,
): string {
  const { accounts, lines, repayments } = bookkeeping(report, finance);
  return csv([
    [
      "Date",
      "Document",
      "Description",
      "Debit account",
      "Credit account",
      "Amount",
      "Currency",
      "Member",
      "Member ID",
      "Expense ID",
    ],
    ...lines.map((line) => [
      line.date,
      documentNumber(line.id),
      `${line.member}: ${line.comment}`,
      accounts.expense,
      accounts.payable,
      amount(line.amountCents),
      line.currency,
      line.member,
      line.memberId,
      line.id,
    ]),
    ...repayments.map((repayment) => [
      repayment.date,
      documentNumber(repayment.id),
      `Owed back by ${repayment.member}: ${repayment.reason}`,
      accounts.payable,
      accounts.expense,
      amount(repayment.amountCents),
      repayment.currency,
      repayment.member,
      repayment.memberId,
      repayment.expenseId,
    ]),
  ]);
}
