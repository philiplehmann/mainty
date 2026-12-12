import { Elysia } from "elysia";
import {
  type AbsenceMessageResponse,
  type AbsenceMessagesResponse,
  AbsenceModel,
} from "../../../../shared/api/absences";
import { access } from "../../plugins/access";
import { reply } from "../../utils/reply";
import { resultForViewer } from "../state/service";
import {
  addAbsence,
  listAbsenceMessages,
  postAbsenceMessage,
  removeAbsence,
  reviewAbsence,
  updateAbsence,
} from "./service";

const feature = { feature: "absences" } as const;

/** Team members name only themselves as the absence's member. */
const ownAbsence = (denied: string) =>
  ({ feature: "absences", member: { in: "body", denied } }) as const;

export const absences = new Elysia({ prefix: "/api/orgs/:org/absences" })
  .use(access)
  .post(
    "",
    async ({ body, viewer, set }) => {
      return reply(
        set,
        resultForViewer(
          await addAbsence(viewer.organizationId, viewer, body),
          viewer,
        ),
      );
    },
    {
      org: ownAbsence("Team members may only add their own absences."),
      body: AbsenceModel.absence,
    },
  )
  .get(
    "/messages",
    async ({ query, viewer }): Promise<AbsenceMessagesResponse> => ({
      messages: await listAbsenceMessages(
        viewer.organizationId,
        viewer,
        query.memberId,
      ),
    }),
    {
      org: {
        feature: "absences",
        member: {
          in: "query",
          denied: "Team members may only see their own absence messages.",
        },
      },
      query: AbsenceModel.messagesQuery,
    },
  )
  .put(
    "/:absenceId",
    async ({ body, params, viewer, set }) => {
      return reply(
        set,
        resultForViewer(
          await updateAbsence(
            viewer.organizationId,
            viewer,
            params.absenceId,
            body,
          ),
          viewer,
        ),
      );
    },
    {
      org: ownAbsence("Team members may only edit their own absences."),
      body: AbsenceModel.absence,
    },
  )
  .delete(
    "/:absenceId",
    async ({ params, viewer, set }) => {
      return reply(
        set,
        resultForViewer(
          await removeAbsence(viewer.organizationId, viewer, params.absenceId),
          viewer,
        ),
      );
    },
    { org: feature },
  )
  .post(
    "/:absenceId/review",
    async ({ body, params, viewer, set }) => {
      return reply(
        set,
        await reviewAbsence(
          viewer.organizationId,
          viewer,
          params.absenceId,
          body,
        ),
      );
    },
    {
      org: { admin: "approve or reject absences", feature: "absences" },
      body: AbsenceModel.review,
    },
  )
  .post(
    "/:absenceId/messages",
    async ({ body, params, viewer }): Promise<AbsenceMessageResponse> => ({
      message: await postAbsenceMessage(
        viewer.organizationId,
        viewer,
        params.absenceId,
        body.body,
      ),
    }),
    { org: feature, body: AbsenceModel.message },
  );
