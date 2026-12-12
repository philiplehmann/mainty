import { type ExchangeRates, previewInBase } from "../../../shared/currency";
import type { Expense } from "../../../shared/types";
import { formatMoney } from "../../org/format";

/** Rough conversions into the organization's currency, never exact amounts. */
export function previewer(exchange: ExchangeRates | null, base: string) {
  return {
    one(expense: Expense): string | null {
      if (!exchange || expense.currency === base) return null;
      const cents = previewInBase(
        expense.amountCents,
        expense.currency,
        exchange,
      );
      return cents === null ? null : `≈ ${formatMoney(cents, base)}`;
    },
    total(expenses: Expense[]): string | null {
      if (!exchange || expenses.every((expense) => expense.currency === base))
        return null;
      let cents = 0;
      const missing = new Set<string>();
      for (const expense of expenses) {
        const converted = previewInBase(
          expense.amountCents,
          expense.currency,
          exchange,
        );
        if (converted === null) missing.add(expense.currency);
        else cents += converted;
      }
      return `≈ ${formatMoney(cents, base)} in total${missing.size ? ` (without ${[...missing].join(", ")})` : ""}`;
    },
  };
}

export const previewNote =
  "Preview only: converted at reference rates, not the amount to reimburse.";
