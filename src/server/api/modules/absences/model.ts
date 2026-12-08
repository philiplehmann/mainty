import { t } from "elysia";
import {
  absenceStatusValues,
  absenceTypeValues,
} from "../../../../shared/types";
import { clock, endClock, id, isoDate } from "../../utils/schema";

export const AbsenceModel = {
  /** Approval fields are not part of the input; the server sets them. */
  absence: t.Object({
    id,
    memberId: id,
    type: t.UnionEnum(absenceTypeValues),
    startDate: isoDate,
    endDate: isoDate,
    startTime: t.Union([clock, t.Null()]),
    endTime: t.Union([endClock, t.Null()]),
    note: t.String({ maxLength: 180 }),
  }),
  review: t.Object({
    status: t.UnionEnum(absenceStatusValues),
    message: t.Optional(t.String({ maxLength: 1000 })),
  }),
  message: t.Object({
    body: t.String({ minLength: 1, maxLength: 1000 }),
  }),
  messagesQuery: t.Object({
    memberId: t.Optional(id),
  }),
} as const;
