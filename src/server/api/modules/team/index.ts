import { Elysia, t } from "elysia";
import { canManageMember } from "../../../../shared/permissions";
import type { WorkSchedule } from "../../../../shared/types";
import { actorOf } from "../../../db/audit";
import { loadState } from "../../../db/repository";
import { access } from "../../plugins/access";
import { reply } from "../../utils/reply";
import { resultForViewer, stateForViewer } from "../state/service";
import { TeamModel } from "./model";
import {
  addMember,
  openGravatar,
  setAvatar,
  setSchedule,
  unlinkMember,
} from "./service";

const photoDenied = { error: "Team members may only change their own photo." };

export const team = new Elysia({ prefix: "/api/orgs/:org/team" })
  .use(access)
  .post(
    "",
    async ({ body, viewer, set }) => {
      return reply(
        set,
        await addMember(viewer.organizationId, actorOf(viewer), {
          ...body,
          schedule: body.schedule as WorkSchedule,
        }),
      );
    },
    { org: { admin: "add team members" }, body: TeamModel.member },
  )
  .put(
    "/:memberId/schedule",
    async ({ body, params, viewer, set, status }) => {
      if (!canManageMember(viewer, params.memberId))
        return status(403, {
          error: "Team members may only change their own working schedule.",
        });
      return reply(
        set,
        resultForViewer(
          await setSchedule(
            viewer.organizationId,
            actorOf(viewer),
            params.memberId,
            body as WorkSchedule,
          ),
          viewer,
        ),
      );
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
      if (!canManageMember(viewer, params.memberId))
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
      if (!canManageMember(viewer, params.memberId))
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
