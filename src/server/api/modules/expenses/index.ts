import { Elysia } from "elysia";
import { latestRates } from "../../../exchange-rates";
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

const feature = { feature: "expenses" } as const;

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
    { org: feature, query: ExpenseModel.query },
  )
  .get(
    "/report",
    ({ query, viewer }) => expenseReport(viewer.organizationId, viewer, query),
    { org: feature, query: ExpenseModel.report },
  )
  // Reference rates into the organization's currency, for previews only.
  .get(
    "/exchange-rates",
    async ({ viewer }) => ({
      exchangeRates: await latestRates(viewer.organizationCurrency),
    }),
    { org: feature },
  )
  .post(
    "",
    async ({ body, viewer }) => ({
      expense: await createExpense(viewer.organizationId, viewer, body),
    }),
    { org: feature, body: ExpenseModel.form },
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
    { org: feature, body: ExpenseModel.form },
  )
  .delete(
    "/:expenseId",
    async ({ params, viewer }) => {
      await deleteExpense(viewer.organizationId, viewer, params.expenseId);
      return { deleted: true };
    },
    { org: feature },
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
    {
      org: { admin: "review expenses", feature: "expenses" },
      body: ExpenseModel.review,
    },
  )
  .get(
    "/:expenseId/receipt",
    ({ params, viewer }) =>
      openReceipt(viewer.organizationId, viewer, params.expenseId),
    { org: feature },
  );
