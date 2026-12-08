import { Elysia } from "elysia";
import type { TimeEntry } from "../../../../shared/types";
import { access } from "../../plugins/access";
import { TimeModel } from "./model";
import {
  createEntry,
  deleteEntry,
  listTime,
  startTimer,
  stopTimer,
  updateEntry,
} from "./service";

export const time = new Elysia({ prefix: "/api/orgs/:org/time" })
  .use(access)
  .get(
    "",
    ({ query, viewer }) => listTime(viewer.organizationId, viewer, query),
    {
      org: true,
      query: TimeModel.query,
    },
  )
  .post(
    "",
    async ({ body, viewer }) => ({
      entry: await createEntry(
        viewer.organizationId,
        viewer,
        body as TimeEntry,
      ),
    }),
    { org: true, body: TimeModel.entry },
  )
  .put(
    "/:entryId",
    async ({ body, params, viewer }) => ({
      entry: await updateEntry(
        viewer.organizationId,
        viewer,
        params.entryId,
        body as TimeEntry,
      ),
    }),
    { org: true, body: TimeModel.entry },
  )
  .delete(
    "/:entryId",
    async ({ params, viewer }) => {
      await deleteEntry(viewer.organizationId, viewer, params.entryId);
      return { deleted: true };
    },
    { org: true },
  )
  .post(
    "/start",
    async ({ body, viewer }) => ({
      entry: await startTimer(viewer.organizationId, viewer, body),
    }),
    { org: true, body: TimeModel.start },
  )
  .post(
    "/stop",
    ({ body, viewer }) => stopTimer(viewer.organizationId, viewer, body),
    { org: true, body: TimeModel.stop },
  );
