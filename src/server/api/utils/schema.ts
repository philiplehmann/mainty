import { t } from "elysia";
import { STATE_LIMITS } from "../../limits";

// Request schemas mirror the database constraints so bad input fails fast.
export const id = t.String({ minLength: 1, maxLength: 120 });
export const isoDate = t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
export const clock = t.String({ pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$" });
export const endClock = t.String({
  pattern: "^(?:(?:[01]\\d|2[0-3]):[0-5]\\d|24:00)$",
});
export const weekdays = t.Array(t.Integer({ minimum: 0, maximum: 6 }), {
  maxItems: 7,
  uniqueItems: true,
});
/** A nullable amount with at most two decimals (validated further on save). */
export function amount(maximum: number) {
  return t.Union([t.Number({ minimum: 0, maximum }), t.Null()]);
}
export const intervalWeeks = t.Integer({ minimum: 1, maximum: 52 });

export const policySchema = t.Object({
  mode: t.UnionEnum(["fixed", "rotation"]),
  memberIds: t.Array(id, {
    minItems: 1,
    maxItems: STATE_LIMITS.team,
    uniqueItems: true,
  }),
  rotationCycle: t.UnionEnum(["week", "occurrence"]),
  anchorDate: isoDate,
});

export const scheduleSchema = t.Object({
  rules: t.Array(
    t.Object({
      id,
      weekdays: t.Array(t.Integer({ minimum: 0, maximum: 6 }), {
        minItems: 1,
        maxItems: 7,
        uniqueItems: true,
      }),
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
