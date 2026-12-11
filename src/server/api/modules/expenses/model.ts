import { t } from "elysia";
import { expenseStatusValues } from "../../../../shared/types";
import { reportFormats } from "../../../reports/expense-report";
import { id, isoDate } from "../../utils/schema";

/** Multipart form fields arrive as strings. */
export const ExpenseModel = {
  form: t.Object({
    id: t.Optional(id),
    memberId: t.Optional(id),
    date: isoDate,
    amount: t.String({ pattern: "^\\d{1,7}(?:[.,]\\d{1,2})?$" }),
    currency: t.String({ pattern: "^[A-Z]{3}$" }),
    comment: t.String({ minLength: 1, maxLength: 500 }),
    // Not t.UnionEnum: Elysia fills a missing optional UnionEnum with its first
    // value, which would remove the receipt on every edit.
    removeReceipt: t.Optional(t.Union([t.Literal("true"), t.Literal("false")])),
    receipt: t.Optional(t.File()),
  }),
  review: t.Object({
    status: t.UnionEnum(expenseStatusValues),
    note: t.String({ maxLength: 500 }),
  }),
  query: t.Object({ memberId: t.Optional(id) }),
  report: t.Object({
    format: t.UnionEnum(reportFormats),
    from: t.Optional(isoDate),
    to: t.Optional(isoDate),
    // Not t.UnionEnum, for the same reason as removeReceipt.
    status: t.Optional(
      t.Union(expenseStatusValues.map((status) => t.Literal(status))),
    ),
    memberId: t.Optional(id),
    executionDate: t.Optional(isoDate),
  }),
} as const;
