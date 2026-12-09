import { Elysia, t } from "elysia";
import { isValidISODate } from "../../../../shared/dates";
import type { MaintenanceState } from "../../../../shared/types";
import { loadState } from "../../../db/repository";
import { buildPlan } from "../../../scheduler";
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
  .get(
    "/plan",
    async ({ query, viewer, set }) => {
      if (!isValidISODate(query.start)) {
        set.status = 422;
        return { error: "Invalid start date." };
      }
      return {
        plan: buildPlan(
          await loadState(viewer.organizationId),
          query.start,
          query.weeks,
        ),
      };
    },
    {
      org: true,
      query: t.Object({
        start: t.String(),
        weeks: t.Numeric({ minimum: 1, maximum: 52, multipleOf: 1 }),
      }),
    },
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
