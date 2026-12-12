import { t } from "elysia";
import { AMOUNT_PATTERN, CURRENCY_PATTERN } from "../../../shared/currency";
import { STATE_LIMITS } from "../../limits";

// Request schemas mirror the database constraints so bad input fails fast.

/**
 * One of a fixed set of strings. Use this instead of `t.UnionEnum`: Elysia fills
 * a missing `t.UnionEnum` field with its first value instead of rejecting the
 * request, so a review without a status would silently reset it to the first.
 */
export function oneOf<const T extends readonly [string, ...string[]]>(
  values: T,
) {
  return t.Union<Literals<T>>(
    values.map((value) => t.Literal(value)) as unknown as [...Literals<T>],
  );
}

type Literals<T extends readonly string[]> = {
  -readonly [K in keyof T]: ReturnType<typeof t.Literal<T[K]>>;
};

export const id = t.String({ minLength: 1, maxLength: 120 });
export const isoDate = t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
export const clock = t.String({ pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$" });
export const endClock = t.String({
  pattern: "^(?:(?:[01]\\d|2[0-3]):[0-5]\\d|24:00)$",
});
/** Distinct weekdays, 0 (Monday) to 6 (Sunday). */
const weekdayList = (minItems = 0) =>
  t.Array(t.Integer({ minimum: 0, maximum: 6 }), {
    minItems,
    maxItems: 7,
    uniqueItems: true,
  });
export const weekdays = weekdayList();
/** A money amount as typed, e.g. "12.50" or "12,5". */
export const amountText = t.String({ pattern: AMOUNT_PATTERN });
export const currencyCode = t.String({ pattern: CURRENCY_PATTERN });
/** A nullable amount with at most two decimals (validated further on save). */
export function amount(maximum: number) {
  return t.Union([t.Number({ minimum: 0, maximum }), t.Null()]);
}
export const intervalWeeks = t.Integer({ minimum: 1, maximum: 52 });

export const policySchema = t.Object({
  mode: oneOf(["fixed", "rotation"]),
  memberIds: t.Array(id, {
    minItems: 1,
    maxItems: STATE_LIMITS.team,
    uniqueItems: true,
  }),
  rotationCycle: oneOf(["week", "occurrence"]),
  anchorDate: isoDate,
});

export const scheduleSchema = t.Object({
  rules: t.Array(
    t.Object({
      id,
      weekdays: weekdayList(1),
      startTime: t.Union([clock, t.Null()]),
      endTime: t.Union([endClock, t.Null()]),
      intervalWeeks,
      startDate: isoDate,
      endDate: t.Union([isoDate, t.Null()]),
    }),
    { maxItems: 20 },
  ),
  exceptions: t.Array(
    t.Object({
      date: isoDate,
      working: t.Boolean(),
      startTime: t.Union([clock, t.Null()]),
      endTime: t.Union([endClock, t.Null()]),
    }),
    { maxItems: 1000 },
  ),
});
