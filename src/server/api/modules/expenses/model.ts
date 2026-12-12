import { t } from "elysia";
import {
  expenseRequestKindValues,
  expenseStatusValues,
} from "../../../../shared/types";
import { reportFormats } from "../../../reports/expense-report";
import { id, isoDate, oneOf } from "../../utils/schema";

/** Multipart form fields arrive as strings. */
export const ExpenseModel = {
  form: t.Object({
    id: t.Optional(id),
    memberId: t.Optional(id),
    date: isoDate,
    amount: t.String({ pattern: "^\\d{1,7}(?:[.,]\\d{1,2})?$" }),
    currency: t.String({ pattern: "^[A-Z]{3}$" }),
    comment: t.String({ minLength: 1, maxLength: 500 }),
    removeReceipt: t.Optional(oneOf(["true", "false"])),
    receipt: t.Optional(t.File()),
  }),
  review: t.Object({
    status: oneOf(expenseStatusValues),
    note: t.String({ maxLength: 500 }),
  }),
  query: t.Object({ memberId: t.Optional(id) }),
  /** A request to remove an approved expense or lower a reimbursed one. */
  changeRequest: t.Object({
    kind: oneOf(expenseRequestKindValues),
    /** The lower amount, for `reduce`. */
    amount: t.Optional(t.String({ pattern: "^\\d{1,7}(?:[.,]\\d{1,2})?$" })),
    reason: t.String({ minLength: 1, maxLength: 500 }),
  }),
  decision: t.Object({
    accept: t.Boolean(),
    note: t.String({ maxLength: 500 }),
  }),
  report: t.Object({
    format: oneOf(reportFormats),
    from: t.Optional(isoDate),
    to: t.Optional(isoDate),
    status: t.Optional(oneOf(expenseStatusValues)),
    memberId: t.Optional(id),
    executionDate: t.Optional(isoDate),
  }),
} as const;
