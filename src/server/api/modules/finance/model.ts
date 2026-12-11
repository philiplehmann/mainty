import { t } from "elysia";

const optionalText = (maxLength: number) =>
  t.Union([t.String({ maxLength }), t.Null()]);

export const FinanceModel = {
  settings: t.Object({
    iban: optionalText(42),
    bic: optionalText(11),
    expenseAccount: optionalText(20),
    payableAccount: optionalText(20),
    datevConsultant: t.Union([
      t.Integer({ minimum: 1001, maximum: 9_999_999 }),
      t.Null(),
    ]),
    datevClient: t.Union([
      t.Integer({ minimum: 1, maximum: 99_999 }),
      t.Null(),
    ]),
    fiscalYearStartMonth: t.Integer({ minimum: 1, maximum: 12 }),
    accountLength: t.Integer({ minimum: 4, maximum: 8 }),
  }),
  paymentDetails: t.Object({
    iban: t.String({ minLength: 1, maxLength: 42 }),
    bic: optionalText(11),
    street: optionalText(70),
    postalCode: optionalText(16),
    town: t.String({ maxLength: 35 }),
    country: t.String({ pattern: "^[A-Za-z]{2}$" }),
  }),
} as const;
