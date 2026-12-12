import { Type } from "@sinclair/typebox";
import { clock, endClock, id, isoDate, isoMonth, nullable } from "./primitives";

const comment = Type.String({ maxLength: 500 });
const booking = {
  projectId: Type.Optional(nullable(id)),
  taskId: Type.Optional(nullable(id)),
};

/** Request schemas of `/api/orgs/:org/time`. */
export const TimeModel = {
  query: Type.Object({
    month: Type.Optional(isoMonth),
    today: Type.Optional(isoDate),
    from: isoDate,
    to: isoDate,
    memberId: Type.Optional(id),
  }),
  entry: Type.Object({
    id,
    memberId: id,
    date: isoDate,
    startTime: clock,
    endTime: nullable(endClock),
    comment,
    ...booking,
  }),
  start: Type.Object({
    date: isoDate,
    time: clock,
    comment: Type.Optional(comment),
    ...booking,
  }),
  stop: Type.Object({ date: isoDate, time: clock }),
} as const;
