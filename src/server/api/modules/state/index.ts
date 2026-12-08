import { Elysia } from "elysia";
import type { MaintenanceState } from "../../../../shared/types";
import { loadState } from "../../../db/repository";
import { access } from "../../plugins/access";
import { StateModel } from "./model";
import { saveSubmittedState } from "./service";

export const state = new Elysia({ prefix: "/api/orgs/:org" })
  .use(access)
  .get(
    "/state",
    async ({ viewer }) => ({
      state: await loadState(viewer.organizationId),
      viewer,
    }),
    { org: true },
  )
  .put(
    "/state",
    async ({ body, viewer, set }) => {
      const result = await saveSubmittedState(
        viewer.organizationId,
        body as MaintenanceState,
        viewer,
      );
      set.status = result.status;
      return result.body;
    },
    { org: true, body: StateModel.state },
  );
