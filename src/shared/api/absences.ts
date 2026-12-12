import { type Static, Type } from "@sinclair/typebox";
import {
  type AbsenceMessage,
  absenceStatusValues,
  absenceTypeValues,
} from "../types";
import { clock, endClock, id, isoDate, nullable, oneOf } from "./primitives";

/** Request schemas of `/api/orgs/:org/absences`. */
export const AbsenceModel = {
  /** Approval fields are not part of the input; the server sets them. */
  absence: Type.Object({
    id,
    memberId: id,
    type: oneOf(absenceTypeValues),
    startDate: isoDate,
    endDate: isoDate,
    startTime: nullable(clock),
    endTime: nullable(endClock),
    note: Type.String({ maxLength: 180 }),
  }),
  review: Type.Object({
    status: oneOf(absenceStatusValues),
    message: Type.Optional(Type.String({ maxLength: 1000 })),
  }),
  message: Type.Object({
    body: Type.String({ minLength: 1, maxLength: 1000 }),
  }),
  messagesQuery: Type.Object({
    memberId: Type.Optional(id),
  }),
} as const;

/** An absence as submitted: the approval fields are decided by the server. */
export type AbsenceInput = Static<typeof AbsenceModel.absence>;

export type AbsenceReview = Static<typeof AbsenceModel.review>;

/** `GET /absences/messages`: all for administrators, own absences for members. */
export interface AbsenceMessagesResponse {
  messages: AbsenceMessage[];
}

/** `POST /absences/:absenceId/messages` */
export interface AbsenceMessageResponse {
  message: AbsenceMessage;
}
