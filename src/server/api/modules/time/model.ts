import { t } from "elysia";
import { clock, endClock, id, isoDate } from "../../utils/schema";

const comment = t.String({ maxLength: 500 });
const booking = {
  projectId: t.Optional(t.Union([id, t.Null()])),
  taskId: t.Optional(t.Union([id, t.Null()])),
};

export const TimeModel = {
  query: t.Object({
    month: t.Optional(t.String({ pattern: "^\\d{4}-(0[1-9]|1[0-2])$" })),
    today: t.Optional(isoDate),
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
    ...booking,
  }),
  start: t.Object({
    date: isoDate,
    time: clock,
    comment: t.Optional(comment),
    ...booking,
  }),
  stop: t.Object({ date: isoDate, time: clock }),
} as const;
