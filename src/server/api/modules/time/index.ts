import { Elysia } from "elysia";
import type { DeletedResponse } from "../../../../shared/api/common";
import { type TimeEntryResponse, TimeModel } from "../../../../shared/api/time";
import { access } from "../../plugins/access";
import { workHoursReport } from "./report";
import {
  createEntry,
  deleteEntry,
  listTime,
  startTimer,
  stopTimer,
  updateEntry,
  withBooking,
} from "./service";

const feature = { feature: "time" } as const;

/** Team members track and see only their own time. */
const ownTime = (from: "query" | "body", denied: string) =>
  ({ feature: "time", member: { in: from, denied } }) as const;

export const time = new Elysia({ prefix: "/api/orgs/:org/time" })
  .use(access)
  .get(
    "",
    ({ query, viewer }) => listTime(viewer.organizationId, viewer, query),
    {
      org: ownTime("query", "Team members may only see their own time."),
      query: TimeModel.query,
    },
  )
  .get(
    "/report",
    ({ query, viewer }) =>
      workHoursReport(viewer.organizationId, viewer, query),
    {
      org: ownTime("query", "Team members may only see their own time."),
      query: TimeModel.report,
    },
  )
  .post(
    "",
    async ({ body, viewer }): Promise<TimeEntryResponse> => ({
      entry: await createEntry(
        viewer.organizationId,
        viewer,
        withBooking(body),
      ),
    }),
    {
      org: ownTime("body", "Team members may only track their own time."),
      body: TimeModel.entry,
    },
  )
  .put(
    "/:entryId",
    async ({ body, params, viewer }): Promise<TimeEntryResponse> => ({
      entry: await updateEntry(
        viewer.organizationId,
        viewer,
        params.entryId,
        withBooking(body),
      ),
    }),
    {
      org: ownTime("body", "Team members may only track their own time."),
      body: TimeModel.entry,
    },
  )
  .delete(
    "/:entryId",
    async ({ params, viewer }): Promise<DeletedResponse> => {
      await deleteEntry(viewer.organizationId, viewer, params.entryId);
      return { deleted: true };
    },
    { org: feature },
  )
  .post(
    "/start",
    async ({ body, viewer }): Promise<TimeEntryResponse> => ({
      entry: await startTimer(viewer.organizationId, viewer, body),
    }),
    { org: feature, body: TimeModel.start },
  )
  .post(
    "/stop",
    ({ body, viewer }) => stopTimer(viewer.organizationId, viewer, body),
    { org: feature, body: TimeModel.stop },
  );
