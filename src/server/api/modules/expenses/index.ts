import { Elysia } from "elysia";
import type { DeletedResponse } from "../../../../shared/api/common";
import {
  type ExchangeRatesResponse,
  ExpenseModel,
  type ExpenseResponse,
  type ExpensesResponse,
} from "../../../../shared/api/expenses";
import { latestRates } from "../../../exchange-rates";
import { access } from "../../plugins/access";
import { expenseForm } from "./form";
import {
  decideRequest,
  markRepaid,
  requestChange,
  withdrawRequest,
} from "./requests";
import {
  createExpense,
  deleteExpense,
  expenseReport,
  listExpenses,
  reviewExpense,
  updateExpense,
} from "./service";

const feature = { feature: "expenses" } as const;

/** Team members see and submit only their own expenses. */
const ownExpenses = (from: "query" | "body", denied: string) =>
  ({ feature: "expenses", member: { in: from, denied } }) as const;
const seeOwn = ownExpenses(
  "query",
  "Team members may only see their own expenses.",
);

export const expenses = new Elysia({ prefix: "/api/orgs/:org/expenses" })
  .use(access)
  .get(
    "",
    async ({ query, viewer }): Promise<ExpensesResponse> => ({
      expenses: await listExpenses(
        viewer.organizationId,
        viewer,
        query.memberId,
      ),
    }),
    { org: seeOwn, query: ExpenseModel.query },
  )
  .get(
    "/report",
    ({ query, viewer }) => expenseReport(viewer.organizationId, viewer, query),
    { org: seeOwn, query: ExpenseModel.report },
  )
  // Reference rates into the organization's currency, for previews only.
  .get(
    "/exchange-rates",
    async ({ viewer }): Promise<ExchangeRatesResponse> => ({
      exchangeRates: await latestRates(viewer.organizationCurrency),
    }),
    { org: feature },
  )
  .post(
    "",
    async ({ body, viewer }): Promise<ExpenseResponse> => ({
      expense: await createExpense(viewer.organizationId, viewer, body),
    }),
    {
      org: ownExpenses(
        "body",
        "Team members may only submit their own expenses.",
      ),
      body: expenseForm,
    },
  )
  .put(
    "/:expenseId",
    async ({ body, params, viewer }): Promise<ExpenseResponse> => ({
      expense: await updateExpense(
        viewer.organizationId,
        viewer,
        params.expenseId,
        body,
      ),
    }),
    { org: feature, body: expenseForm },
  )
  .delete(
    "/:expenseId",
    async ({ params, viewer }): Promise<DeletedResponse> => {
      await deleteExpense(viewer.organizationId, viewer, params.expenseId);
      return { deleted: true };
    },
    { org: feature },
  )
  .post(
    "/:expenseId/review",
    async ({ body, params, viewer }): Promise<ExpenseResponse> => ({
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
  .post(
    "/:expenseId/requests",
    async ({ body, params, viewer }): Promise<ExpenseResponse> => ({
      expense: await requestChange(
        viewer.organizationId,
        viewer,
        params.expenseId,
        body,
      ),
    }),
    { org: feature, body: ExpenseModel.changeRequest },
  )
  .delete(
    "/:expenseId/requests/:requestId",
    async ({ params, viewer }): Promise<ExpenseResponse> => ({
      expense: await withdrawRequest(
        viewer.organizationId,
        viewer,
        params.expenseId,
        params.requestId,
      ),
    }),
    { org: feature },
  )
  .post(
    "/:expenseId/requests/:requestId/decision",
    ({ body, params, viewer }) =>
      decideRequest(
        viewer.organizationId,
        viewer,
        params.expenseId,
        params.requestId,
        body,
      ),
    {
      org: { admin: "decide on expense requests", feature: "expenses" },
      body: ExpenseModel.decision,
    },
  )
  .post(
    "/:expenseId/repayments/:repaymentId/repaid",
    async ({ params, viewer }): Promise<ExpenseResponse> => ({
      expense: await markRepaid(
        viewer.organizationId,
        viewer,
        params.expenseId,
        params.repaymentId,
      ),
    }),
    { org: { admin: "record repayments", feature: "expenses" } },
  );
