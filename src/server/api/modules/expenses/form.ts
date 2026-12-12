import { t } from "elysia";
import { ExpenseModel } from "../../../../shared/api/expenses";

/** The shared form fields plus the receipt, which only Elysia can describe. */
export const expenseForm = t.Object({
  ...ExpenseModel.form.properties,
  receipt: t.Optional(t.File()),
});
