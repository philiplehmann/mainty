import { t } from "elysia";
import { clock, endClock, id, isoDate } from "../../utils/schema";

const comment = t.String({ maxLength: 500 });

export const TimeModel = {
  query: t.Object({
    from: isoDate,
    to: isoDate,
    memberId: t.Optional(id),
  }),
  entry: t.Object({
    id,
    memberId: id,
    date: isoDate,
    startTime: clock,
    endTime: t.Union([endClock, t.Null()]),
    comment,
  }),
  start: t.Object({ date: isoDate, time: clock, comment: t.Optional(comment) }),
  stop: t.Object({ date: isoDate, time: clock }),
} as const;
