import { Elysia } from "elysia";
import { access } from "../../plugins/access";
import { ExpenseModel } from "./model";
import {
  createExpense,
  deleteExpense,
  expenseReport,
  listExpenses,
  openReceipt,
  reviewExpense,
  updateExpense,
} from "./service";

export const expenses = new Elysia({ prefix: "/api/orgs/:org/expenses" })
  .use(access)
  .get(
    "",
    async ({ query, viewer }) => ({
      expenses: await listExpenses(
        viewer.organizationId,
        viewer,
        query.memberId,
      ),
    }),
    { org: true, query: ExpenseModel.query },
  )
  .get(
    "/report",
    ({ query, viewer }) => expenseReport(viewer.organizationId, viewer, query),
    { org: true, query: ExpenseModel.report },
  )
  .post(
    "",
    async ({ body, viewer }) => ({
      expense: await createExpense(viewer.organizationId, viewer, body),
    }),
    { org: true, body: ExpenseModel.form },
  )
  .put(
    "/:expenseId",
    async ({ body, params, viewer }) => ({
      expense: await updateExpense(
        viewer.organizationId,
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
      await deleteExpense(viewer.organizationId, viewer, params.expenseId);
      return { deleted: true };
    },
    { org: true },
  )
  .post(
    "/:expenseId/review",
    async ({ body, params, viewer }) => ({
      expense: await reviewExpense(
        viewer.organizationId,
        viewer,
        params.expenseId,
        body,
      ),
    }),
    { org: { admin: "review expenses" }, body: ExpenseModel.review },
  )
  .get(
    "/:expenseId/receipt",
    ({ params, viewer }) =>
      openReceipt(viewer.organizationId, viewer, params.expenseId),
    { org: true },
  );
