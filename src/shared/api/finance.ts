import { type Static, Type } from "@sinclair/typebox";
import { MAX_CURRENCIES } from "../currency";
import type { FinanceSettings, PaymentDetails } from "../types";
import { currencyCode, nullable } from "./primitives";

const optionalText = (maxLength: number) =>
  nullable(Type.String({ maxLength }));

/** Request schemas of `/api/orgs/:org/finance`. */
export const FinanceModel = {
  settings: Type.Object({
    iban: optionalText(42),
    bic: optionalText(11),
    expenseAccount: optionalText(20),
    payableAccount: optionalText(20),
    datevConsultant: nullable(
      Type.Integer({ minimum: 1001, maximum: 9_999_999 }),
    ),
    datevClient: nullable(Type.Integer({ minimum: 1, maximum: 99_999 })),
    fiscalYearStartMonth: Type.Integer({ minimum: 1, maximum: 12 }),
    accountLength: Type.Integer({ minimum: 4, maximum: 8 }),
  }),
  currencies: Type.Object(
    {
      currency: Type.Optional(currencyCode),
      currencies: Type.Optional(
        Type.Array(currencyCode, { minItems: 1, maxItems: MAX_CURRENCIES }),
      ),
    },
    { minProperties: 1 },
  ),
  paymentDetails: Type.Object({
    iban: Type.String({ minLength: 1, maxLength: 42 }),
    bic: optionalText(11),
    street: optionalText(70),
    postalCode: optionalText(16),
    town: Type.String({ maxLength: 35 }),
    country: Type.String({ pattern: "^[A-Za-z]{2}$" }),
  }),
} as const;

export type CurrencyChange = Static<typeof FinanceModel.currencies>;

/** `GET` and `PUT /finance` */
export interface FinanceSettingsResponse {
  settings: FinanceSettings;
}

/** A member's payment details; null when they have none. */
export interface PaymentDetailsResponse {
  details: PaymentDetails | null;
}

/** `PUT /members/:memberId/payment-details` */
export interface SavedPaymentDetailsResponse {
  details: PaymentDetails;
}
