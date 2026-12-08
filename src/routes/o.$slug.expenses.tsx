import { createFileRoute } from "@tanstack/react-router";
import { searchEnum } from "../lib/search";
import { useOrg } from "../org/context";
import { type ExpenseStatus, expenseStatusValues } from "../types";
import { ExpensesView } from "../views/ExpensesView";

export const Route = createFileRoute("/o/$slug/expenses")({
	validateSearch: (
		search: Record<string, unknown>,
	): { status?: ExpenseStatus } => ({
		status: searchEnum(expenseStatusValues, search.status),
	}),
	component: function Page() {
		return <ExpensesView {...useOrg().viewProps} />;
	},
});
