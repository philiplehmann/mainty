import { type TLiteral, Type } from "@sinclair/typebox";
import { AMOUNT_PATTERN, CURRENCY_PATTERN } from "../currency";
import { ISO_DATE_PATTERN, ISO_MONTH_PATTERN } from "../formats";
import { STATE_LIMITS } from "../limits";

// Building blocks for request schemas. They are plain TypeBox, so Elysia
// compiles them ahead of time on the server and the client compiles the same
// schemas to check input before sending. They mirror the database constraints
// so bad input fails fast.

/** One of a fixed set of strings; a missing value is rejected, not defaulted. */
export function oneOf<const T extends readonly [string, ...string[]]>(
  values: T,
) {
  return Type.Union<Literals<T>>(
    values.map((value) => Type.Literal(value)) as unknown as [...Literals<T>],
  );
}

type Literals<T extends readonly string[]> = {
  -readonly [K in keyof T]: TLiteral<T[K]>;
};

/** `schema` or null. */
export function nullable<T extends Parameters<typeof Type.Union>[0][number]>(
  schema: T,
) {
  return Type.Union([schema, Type.Null()]);
}

export const id = Type.String({ minLength: 1, maxLength: 120 });
export const isoDate = Type.String({ pattern: ISO_DATE_PATTERN });
export const isoMonth = Type.String({ pattern: ISO_MONTH_PATTERN });
export const clock = Type.String({ pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$" });
export const endClock = Type.String({
  pattern: "^(?:(?:[01]\\d|2[0-3]):[0-5]\\d|24:00)$",
});
/** A money amount as typed, e.g. "12.50" or "12,5". */
export const amountText = Type.String({ pattern: AMOUNT_PATTERN });
export const currencyCode = Type.String({ pattern: CURRENCY_PATTERN });
/** A positive whole number in a query string; Elysia converts the text. */
export function queryCount(options: { minimum: number; maximum?: number }) {
  return Type.Number({ ...options, multipleOf: 1 });
}

/** Distinct weekdays, 0 (Monday) to 6 (Sunday). */
const weekdayList = (minItems = 0) =>
  Type.Array(Type.Integer({ minimum: 0, maximum: 6 }), {
    minItems,
    maxItems: 7,
    uniqueItems: true,
  });
export const weekdays = weekdayList();
/** A nullable amount with at most two decimals (validated further on save). */
export function amount(maximum: number) {
  return nullable(Type.Number({ minimum: 0, maximum }));
}
export const intervalWeeks = Type.Integer({ minimum: 1, maximum: 52 });

export const policySchema = Type.Object({
  mode: oneOf(["fixed", "rotation"]),
  memberIds: Type.Array(id, {
    minItems: 1,
    maxItems: STATE_LIMITS.team,
    uniqueItems: true,
  }),
  rotationCycle: oneOf(["week", "occurrence"]),
  anchorDate: isoDate,
});

export const scheduleSchema = Type.Object({
  rules: Type.Array(
    Type.Object({
      id,
      weekdays: weekdayList(1),
      startTime: nullable(clock),
      endTime: nullable(endClock),
      intervalWeeks,
      startDate: isoDate,
      endDate: nullable(isoDate),
    }),
    { maxItems: 20 },
  ),
  exceptions: Type.Array(
    Type.Object({
      date: isoDate,
      working: Type.Boolean(),
      startTime: nullable(clock),
      endTime: nullable(endClock),
    }),
    { maxItems: 1000 },
  ),
});
