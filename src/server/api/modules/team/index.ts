import { Elysia, t } from "elysia";
import type { StateResponse } from "../../../../shared/api/state";
import { TeamModel } from "../../../../shared/api/team";
import type { WorkSchedule } from "../../../../shared/types";
import { actorOf } from "../../../db/audit";
import { loadState } from "../../../db/repository";
import { access } from "../../plugins/access";
import { reply } from "../../utils/reply";
import { resultForViewer, stateForViewer } from "../state/service";
import {
  addMember,
  openGravatar,
  setAvatar,
  setSchedule,
  unlinkMember,
} from "./service";

/** Team members change their own photo; administrators anyone's. */
const ownPhoto = {
  member: {
    in: "params",
    denied: "Team members may only change their own photo.",
  },
} as const;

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
    async ({ body, params, viewer, set }) => {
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
    {
      org: {
        member: {
          in: "params",
          denied: "Team members may only change their own working schedule.",
        },
      },
      body: TeamModel.schedule,
    },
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
    async ({ body, params, viewer }) => {
      await setAvatar(
        viewer.organizationId,
        actorOf(viewer),
        params.memberId,
        body.file,
      );
      return {
        state: stateForViewer(await loadState(viewer.organizationId), viewer),
      } satisfies StateResponse;
    },
    { org: ownPhoto, body: t.Object({ file: t.File() }) },
  )
  .delete(
    "/:memberId/avatar",
    async ({ params, viewer }) => {
      await setAvatar(
        viewer.organizationId,
        actorOf(viewer),
        params.memberId,
        null,
      );
      return {
        state: stateForViewer(await loadState(viewer.organizationId), viewer),
      } satisfies StateResponse;
    },
    { org: ownPhoto },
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
      return {
        state: await loadState(viewer.organizationId),
      } satisfies StateResponse;
    },
    { org: { admin: "unlink team accounts" } },
  );
