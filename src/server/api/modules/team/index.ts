import { Elysia } from "elysia";
import type { WorkSchedule } from "../../../../shared/types";
import { loadState } from "../../../db/repository";
import { access } from "../../plugins/access";
import { actorOf, resultForViewer } from "../state/service";
import { TeamModel } from "./model";
import { addMember, setSchedule, unlinkMember } from "./service";

export const team = new Elysia({ prefix: "/api/orgs/:org/team" })
  .use(access)
  .post(
    "",
    async ({ body, viewer, set }) => {
      const result = await addMember(viewer.organizationId, actorOf(viewer), {
        ...body,
        schedule: body.schedule as WorkSchedule,
      });
      set.status = result.status;
      return result.body;
    },
    { org: { admin: "add team members" }, body: TeamModel.member },
  )
  .put(
    "/:memberId/schedule",
    async ({ body, params, viewer, set, status }) => {
      if (!viewer.isAdmin && params.memberId !== viewer.teamMemberId)
        return status(403, {
          error: "Team members may only change their own working schedule.",
        });
      const result = resultForViewer(
        await setSchedule(
          viewer.organizationId,
          actorOf(viewer),
          params.memberId,
          body as WorkSchedule,
        ),
        viewer,
      );
      set.status = result.status;
      return result.body;
    },
    { org: true, body: TeamModel.schedule },
  )
  .post(
    "/:memberId/unlink",
    async ({ params, viewer, status }) => {
      const failure = await unlinkMember(
        viewer.organizationId,
        actorOf(viewer),
        params.memberId,
      );
      if (failure) return status(failure.status, { error: failure.error });
      return { state: await loadState(viewer.organizationId) };
    },
    { org: { admin: "unlink team accounts" } },
  );
