import { type Static, Type } from "@sinclair/typebox";
import type { ExchangeRates } from "../currency";
import { reportFormats } from "../expenses";
import {
  type Expense,
  expenseRequestKindValues,
  expenseStatusValues,
} from "../types";
import { amountText, currencyCode, id, isoDate, oneOf } from "./primitives";

/** Request schemas of `/api/orgs/:org/expenses`. */
export const ExpenseModel = {
  /**
   * Multipart form fields arrive as strings. The server adds the optional
   * `receipt` file, which only Elysia can describe.
   */
  form: Type.Object({
    id: Type.Optional(id),
    memberId: Type.Optional(id),
    date: isoDate,
    amount: amountText,
    currency: currencyCode,
    comment: Type.String({ minLength: 1, maxLength: 500 }),
    removeReceipt: Type.Optional(oneOf(["true", "false"])),
  }),
  review: Type.Object({
    status: oneOf(expenseStatusValues),
    note: Type.String({ maxLength: 500 }),
  }),
  query: Type.Object({ memberId: Type.Optional(id) }),
  /** A request to remove an approved expense or lower a reimbursed one. */
  changeRequest: Type.Object({
    kind: oneOf(expenseRequestKindValues),
    /** The lower amount, for `reduce`. */
    amount: Type.Optional(amountText),
    reason: Type.String({ minLength: 1, maxLength: 500 }),
  }),
  decision: Type.Object({
    accept: Type.Boolean(),
    note: Type.String({ maxLength: 500 }),
  }),
  report: Type.Object({
    format: oneOf(reportFormats),
    from: Type.Optional(isoDate),
    to: Type.Optional(isoDate),
    status: Type.Optional(oneOf(expenseStatusValues)),
    memberId: Type.Optional(id),
    /** Payment files only: when the bank should pay; defaults to today. */
    executionDate: Type.Optional(isoDate),
  }),
} as const;

export type ExpenseReportQuery = Static<typeof ExpenseModel.report>;
export type ExpenseReview = Static<typeof ExpenseModel.review>;
export type ExpenseChangeRequest = Static<typeof ExpenseModel.changeRequest>;
export type ExpenseDecision = Static<typeof ExpenseModel.decision>;

/** `GET /expenses` */
export interface ExpensesResponse {
  expenses: Expense[];
}

/** Every change to one expense answers with it. */
export interface ExpenseResponse {
  expense: Expense;
}

/** A decided request; the expense is null once removed. */
export interface ExpenseDecisionResponse {
  expense: Expense | null;
}

/** Reference rates into the organization's currency; null when unavailable. */
export interface ExchangeRatesResponse {
  exchangeRates: ExchangeRates | null;
}
