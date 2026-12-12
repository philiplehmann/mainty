import { Elysia } from "elysia";
import {
  type OrganizationStateResponse,
  type PlanResponse,
  StateModel,
} from "../../../../shared/api/state";
import { isValidISODate } from "../../../../shared/dates";
import type { MaintenanceState } from "../../../../shared/types";
import { loadState } from "../../../db/repository";
import { memberSummary } from "../../../member-summary";
import { buildPlan } from "../../../scheduler";
import { access } from "../../plugins/access";
import { reply } from "../../utils/reply";
import { resultForViewer, saveSubmittedState, stateForViewer } from "./service";

export const state = new Elysia({ prefix: "/api/orgs/:org" })
  .use(access)
  .get(
    "/state",
    async ({ viewer }): Promise<OrganizationStateResponse> => ({
      state: stateForViewer(await loadState(viewer.organizationId), viewer),
      viewer,
    }),
    { org: true },
  )
  .get(
    "/members/:memberId/summary",
    async ({ params, query, viewer, set }) => {
      if (!isValidISODate(query.today)) {
        set.status = 400;
        return { error: "Invalid date." };
      }
      const summary = memberSummary(
        await loadState(viewer.organizationId),
        params.memberId,
        query.today,
      );
      if (!summary) {
        set.status = 404;
        return { error: "Member not found." };
      }
      return summary;
    },
    { org: true, query: StateModel.summaryQuery },
  )
  .get(
    "/plan",
    async ({ query, viewer, set }) => {
      if (!isValidISODate(query.start)) {
        set.status = 400;
        return { error: "Invalid start date." };
      }
      return {
        plan: buildPlan(
          await loadState(viewer.organizationId),
          query.start,
          query.weeks,
        ),
      } satisfies PlanResponse;
    },
    {
      org: { feature: "planning" },
      query: StateModel.planQuery,
    },
  )
  .put(
    "/state",
    async ({ body, viewer, set }) => {
      return reply(
        set,
        resultForViewer(
          await saveSubmittedState(
            viewer.organizationId,
            body as MaintenanceState,
            viewer,
          ),
          viewer,
        ),
      );
    },
    { org: true, body: StateModel.state },
  );
