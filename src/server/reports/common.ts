import { centsToDecimal } from "../../shared/currency";
import { toISODate } from "../../shared/dates";
import type {
  ExpenseStatus,
  FinanceSettings,
  PaymentDetails,
} from "../../shared/types";

export interface ReportLine {
  id: string;
  date: string;
  memberId: string;
  member: string;
  comment: string;
  amountCents: number;
  currency: string;
  status: ExpenseStatus;
  receipt: string | null;
  reviewer: string | null;
  /** ISO timestamp. */
  reviewedAt: string | null;
  reviewNote: string;
}

export interface ExpenseReport {
  organization: string;
  /** The organization's slug, a stable identifier for other systems. */
  organizationId: string;
  generatedAt: Date;
  from?: string;
  to?: string;
  status?: ExpenseStatus;
  /** The person the report is limited to, if any. */
  member?: string;
  /** Sorted by date. */
  lines: ReportLine[];
  /**
   * Money owed back on reimbursed expenses, dated when the correction was
   * accepted; accounting files reverse these postings.
   */
  repayments?: RepaymentLine[];
}

export interface RepaymentLine {
  id: string;
  expenseId: string;
  /** When the correction was accepted (YYYY-MM-DD). */
  date: string;
  memberId: string;
  member: string;
  reason: string;
  amountCents: number;
  currency: string;
}

/** What payment and accounting exports need beyond the expenses. */
export interface FinanceContext {
  settings: FinanceSettings;
  /** Bank details by member ID. */
  payees: Map<string, PaymentDetails>;
  /** Requested execution date of a payment file (YYYY-MM-DD). */
  executionDate: string;
  /**
   * What each person still owes back, in cents, by `memberId|currency`;
   * payment files subtract it from their transfer.
   */
  owedBack?: Map<string, number>;
}

/** A report that cannot be produced as asked, with a message for the user. */
export class ReportError extends Error {}

export const amount = (cents: number) => centsToDecimal(cents);

/**
 * A short voucher number from an expense ID, using only letters, digits and
 * "-" so every accounting format accepts it (DATEV allows at most 36).
 */
export function documentNumber(id: string): string {
  return id
    .replace(/^expense-/, "")
    .replace(/[^A-Za-z0-9-]/g, "")
    .slice(-36);
}

/** Text for XML: escaped, without characters XML 1.0 cannot carry. */
export function xmlText(text: string): string {
  return text
    .replace(
      // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
      "",
    )
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Expenses that belong in the books: approved, whether paid out yet or not. */
function bookable(lines: ReportLine[]): ReportLine[] {
  return lines.filter(
    (line) => line.status === "approved" || line.status === "reimbursed",
  );
}

interface LedgerAccounts {
  expense: string;
  payable: string;
}

/** Both ledger accounts, or a message saying where to set them. */
function ledgerAccounts(settings: FinanceSettings): LedgerAccounts {
  if (!settings.expenseAccount || !settings.payableAccount)
    throw new ReportError(
      "Set the expense and payable accounts under Settings → Finance first.",
    );
  return { expense: settings.expenseAccount, payable: settings.payableAccount };
}

/**
 * What every accounting export starts from: the ledger accounts, the bookable
 * expenses and the repayments. `checkAccounts` may reject the accounts for a
 * format before the export complains that there is nothing to book.
 */
export function bookkeeping(
  report: ExpenseReport,
  finance: FinanceContext,
  checkAccounts: (accounts: LedgerAccounts) => LedgerAccounts = (accounts) =>
    accounts,
): {
  accounts: LedgerAccounts;
  lines: ReportLine[];
  repayments: RepaymentLine[];
} {
  const accounts = checkAccounts(ledgerAccounts(finance.settings));
  const lines = bookable(report.lines);
  const repayments = report.repayments ?? [];
  if (!lines.length && !repayments.length)
    throw new ReportError("There are no approved expenses in this period.");
  return { accounts, lines, repayments };
}

/** The day the report was generated (YYYY-MM-DD, UTC). */
export function reportDate(report: ExpenseReport): string {
  return toISODate(report.generatedAt);
}

/** The first and last expense date, for periods in file headers. */
export function dateRange(
  report: ExpenseReport,
  lines: Pick<ReportLine, "date">[],
): { from: string; to: string } {
  const dates = lines.map((line) => line.date).sort();
  const today = reportDate(report);
  return {
    from: report.from ?? dates[0] ?? today,
    to: report.to ?? dates.at(-1) ?? today,
  };
}
