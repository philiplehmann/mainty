import type { ReactNode } from "react";
import type { ExchangeRates } from "../../../shared/currency";
import type { Expense, ExpenseStatus } from "../../../shared/types";
import { formatDate, Hint, Stat, StatGrid } from "../../components/ui";
import { formatMoney } from "../../org/format";
import { type previewer, previewNote } from "./preview";

/** Per-status totals, with a rough preview in the organization's currency. */
export function ExpenseTotals({
  expenses,
  preview,
  exchange,
  base,
  ratesPending,
}: {
  expenses: Expense[];
  preview: ReturnType<typeof previewer>;
  exchange: ExchangeRates | null;
  base: string;
  ratesPending: boolean;
}) {
  /** "CHF 12.50 · EUR 3.00" for the expenses with this status, with a preview total. */
  function totalsFor(status: ExpenseStatus): ReactNode {
    const matching = expenses.filter((expense) => expense.status === status);
    const sums = new Map<string, number>();
    for (const expense of matching)
      sums.set(
        expense.currency,
        (sums.get(expense.currency) ?? 0) + expense.amountCents,
      );
    if (!sums.size) return "–";
    const total = preview.total(matching);
    return (
      <>
        {[...sums]
          .map(([currency, cents]) => formatMoney(cents, currency))
          .join(" · ")}
        {total && (
          <span
            className="block text-[11px] font-normal text-stone-500"
            title={previewNote}
          >
            {total} (preview)
          </span>
        )}
      </>
    );
  }

  const foreign = expenses.some((expense) => expense.currency !== base);

  return (
    <>
      <StatGrid>
        <Stat
          icon="receipt"
          tone="amber"
          label="waiting for review"
          value={totalsFor("pending")}
          testId="expense-total-pending"
        />
        <Stat
          icon="check"
          tone="blue"
          label="approved, not yet paid"
          value={totalsFor("approved")}
        />
        <Stat
          icon="repeat"
          tone="green"
          label="reimbursed"
          value={totalsFor("reimbursed")}
        />
      </StatGrid>
      {foreign && !ratesPending && (
        <div className="mt-2" data-testid="expense-preview-hint">
          <Hint>
            {exchange
              ? `Amounts marked ≈ are a rough preview in ${base}, converted at reference rates from ${formatDate(exchange.date, { month: "short", day: "numeric", year: "numeric" })}. They are not an exact exchange: reimburse the amount actually paid.`
              : `A preview in ${base} isn't available right now.`}
          </Hint>
        </div>
      )}
    </>
  );
}
