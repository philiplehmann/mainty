/**
 * A double-entry journal as CSV: one posting per approved expense with debit
 * and credit account, and a reversing posting per amount owed back. Swiss
 * accounting software (bexio, Abacus, Banana) has no shared import format, but
 * each can map these columns in its import.
 */
import {
  amount,
  bookable,
  csv,
  documentNumber,
  type ExpenseReport,
  type FinanceContext,
  ledgerAccounts,
  ReportError,
} from "./common";

export function journal(
  report: ExpenseReport,
  finance: FinanceContext,
): string {
  const accounts = ledgerAccounts(finance.settings);
  const lines = bookable(report.lines);
  const repayments = report.repayments ?? [];
  if (!lines.length && !repayments.length)
    throw new ReportError("There are no approved expenses in this period.");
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
