import { createFileRoute } from "@tanstack/react-router";
import { useOrg } from "../org/context";
import { ExpensesView } from "../views/ExpensesView";

export const Route = createFileRoute("/o/$slug/expenses")({
	component: function Page() {
		return <ExpensesView {...useOrg().viewProps} />;
	},
});
