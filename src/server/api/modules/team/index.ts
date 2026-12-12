import { Elysia, t } from "elysia";
import type { WorkSchedule } from "../../../../shared/types";
import { loadState } from "../../../db/repository";
import { access } from "../../plugins/access";
import { actorOf, resultForViewer, stateForViewer } from "../state/service";
import { TeamModel } from "./model";
import {
  addMember,
  openGravatar,
  setAvatar,
  setSchedule,
  unlinkMember,
} from "./service";

const photoDenied = { error: "Team members may only change their own photo." };

/** Team members change their own photo; administrators anyone's. */
function canChangePhoto(
  viewer: { isAdmin: boolean; teamMemberId: string },
  memberId: string,
): boolean {
  return viewer.isAdmin || viewer.teamMemberId === memberId;
}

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
  // Members without an uploaded photo show this; see src/server/gravatar.ts.
  .get(
    "/:memberId/gravatar",
    ({ params, viewer }) =>
      openGravatar(viewer.organizationId, params.memberId),
    { org: true },
  )
  .put(
    "/:memberId/avatar",
    async ({ body, params, viewer, status }) => {
      if (!canChangePhoto(viewer, params.memberId))
        return status(403, photoDenied);
      await setAvatar(
        viewer.organizationId,
        actorOf(viewer),
        params.memberId,
        body.file,
      );
      return {
        state: stateForViewer(await loadState(viewer.organizationId), viewer),
      };
    },
    { org: true, body: t.Object({ file: t.File() }) },
  )
  .delete(
    "/:memberId/avatar",
    async ({ params, viewer, status }) => {
      if (!canChangePhoto(viewer, params.memberId))
        return status(403, photoDenied);
      await setAvatar(
        viewer.organizationId,
        actorOf(viewer),
        params.memberId,
        null,
      );
      return {
        state: stateForViewer(await loadState(viewer.organizationId), viewer),
      };
    },
    { org: true },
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
