import { Elysia } from "elysia";
import { access } from "../../plugins/access";
import { ExpenseModel } from "./model";
import {
	createExpense,
	deleteExpense,
	listExpenses,
	openReceipt,
	reviewExpense,
	updateExpense,
} from "./service";

export const expenses = new Elysia({ prefix: "/api/orgs/:orgId/expenses" })
	.use(access)
	.get(
		"",
		async ({ params, query, viewer }) => ({
			expenses: await listExpenses(params.orgId, viewer, query.memberId),
		}),
		{ org: true, query: ExpenseModel.query },
	)
	.post(
		"",
		async ({ body, params, viewer }) => ({
			expense: await createExpense(params.orgId, viewer, body),
		}),
		{ org: true, body: ExpenseModel.form },
	)
	.put(
		"/:expenseId",
		async ({ body, params, viewer }) => ({
			expense: await updateExpense(
				params.orgId,
				viewer,
				params.expenseId,
				body,
			),
		}),
		{ org: true, body: ExpenseModel.form },
	)
	.delete(
		"/:expenseId",
		async ({ params, viewer }) => {
			await deleteExpense(params.orgId, viewer, params.expenseId);
			return { deleted: true };
		},
		{ org: true },
	)
	.post(
		"/:expenseId/review",
		async ({ body, params, viewer }) => ({
			expense: await reviewExpense(
				params.orgId,
				viewer,
				params.expenseId,
				body,
			),
		}),
		{ org: { admin: "review expenses" }, body: ExpenseModel.review },
	)
	.get(
		"/:expenseId/receipt",
		({ params, viewer }) => openReceipt(params.orgId, viewer, params.expenseId),
		{ org: true },
	);
