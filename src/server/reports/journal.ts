/**
 * A double-entry journal as CSV: one posting per approved expense with debit
 * and credit account. Swiss accounting software (bexio, Abacus, Banana) has no
 * shared import format, but each can map these columns in its import.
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
  if (!lines.length)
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
  ]);
}
