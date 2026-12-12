import { createFileRoute } from "@tanstack/react-router";
import { type ExpenseStatus, expenseStatusValues } from "../../shared/types";
import { searchEnum } from "../lib/search";
import { useOrg } from "../org/context";
import { requireFeature } from "../org/guards";
import { ExpensesView } from "../views/ExpensesView";

export const Route = createFileRoute("/o/$slug/expenses")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { status?: ExpenseStatus } => ({
    status: searchEnum(expenseStatusValues, search.status),
  }),
  beforeLoad: requireFeature("expenses"),
  component: function Page() {
    return <ExpensesView {...useOrg().viewProps} />;
  },
});
