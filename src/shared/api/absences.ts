import { z } from "zod/mini";
import {
  type AbsenceMessage,
  absenceStatusValues,
  absenceTypeValues,
} from "../types";
import { clock, endClock, id, isoDate } from "./primitives";

/** Request schemas of `/api/orgs/:org/absences`. */
export const AbsenceModel = {
  /** Approval fields are not part of the input; the server sets them. */
  absence: z.object({
    id,
    memberId: id,
    type: z.enum(absenceTypeValues),
    startDate: isoDate,
    endDate: isoDate,
    startTime: z.nullable(clock),
    endTime: z.nullable(endClock),
    note: z.string().check(z.maxLength(180)),
  }),
  review: z.object({
    status: z.enum(absenceStatusValues),
    message: z.optional(z.string().check(z.maxLength(1000))),
  }),
  message: z.object({
    body: z.string().check(z.minLength(1), z.maxLength(1000)),
  }),
  messagesQuery: z.object({
    memberId: z.optional(id),
  }),
} as const;

/** An absence as submitted: the approval fields are decided by the server. */
export type AbsenceInput = z.infer<typeof AbsenceModel.absence>;

export type AbsenceReview = z.infer<typeof AbsenceModel.review>;

/** `GET /absences/messages` */
export interface AbsenceMessagesResponse {
  messages: AbsenceMessage[];
}

/** `POST /absences/:absenceId/messages` */
export interface AbsenceMessageResponse {
  message: AbsenceMessage;
}
