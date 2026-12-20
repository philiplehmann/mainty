import { type Static, Type } from "@sinclair/typebox";
import type { TimeEntry } from "../types";
import {
  type WorkHoursReport,
  workReportFormats,
  workRuleSets,
} from "../work-hours";
import {
  clock,
  endClock,
  id,
  isoDate,
  isoMonth,
  nullable,
  oneOf,
} from "./primitives";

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
  /** `GET /time/report`: a work-hour report for a period of at most a year. */
  report: Type.Object({
    format: oneOf(workReportFormats),
    from: isoDate,
    to: isoDate,
    memberId: Type.Optional(id),
    /** Which working-time law to check against; defaults to Switzerland. */
    rules: Type.Optional(oneOf(workRuleSets)),
    /** The viewer's local date: later days have no target yet. */
    today: Type.Optional(isoDate),
  }),
} as const;

export type TimeQuery = Static<typeof TimeModel.query>;
export type TimerStart = Static<typeof TimeModel.start>;
export type TimerStop = Static<typeof TimeModel.stop>;
export type WorkReportQuery = Static<typeof TimeModel.report>;

/** `GET /time/report?format=json`: the report the charts are drawn from. */
export type WorkHoursReportResponse = WorkHoursReport;

/** Creating, changing or starting an entry answers with it. */
export interface TimeEntryResponse {
  entry: TimeEntry;
}

/** `POST /time/stop`: the stopped entry, split at midnight when needed. */
export interface TimerStopResponse {
  entries: TimeEntry[];
  notice: string | null;
}
