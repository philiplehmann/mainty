import { Elysia } from "elysia";
import { access } from "../../plugins/access";
import { resultForViewer } from "../state/service";
import { AbsenceModel } from "./model";
import {
  addAbsence,
  listAbsenceMessages,
  postAbsenceMessage,
  removeAbsence,
  reviewAbsence,
  updateAbsence,
} from "./service";

const feature = { feature: "absences" } as const;

export const absences = new Elysia({ prefix: "/api/orgs/:org/absences" })
  .use(access)
  .post(
    "",
    async ({ body, viewer, set }) => {
      const result = resultForViewer(
        await addAbsence(viewer.organizationId, viewer, body),
        viewer,
      );
      set.status = result.status;
      return result.body;
    },
    { org: feature, body: AbsenceModel.absence },
  )
  .get(
    "/messages",
    async ({ query, viewer }) => ({
      messages: await listAbsenceMessages(
        viewer.organizationId,
        viewer,
        query.memberId,
      ),
    }),
    { org: feature, query: AbsenceModel.messagesQuery },
  )
  .put(
    "/:absenceId",
    async ({ body, params, viewer, set }) => {
      const result = resultForViewer(
        await updateAbsence(
          viewer.organizationId,
          viewer,
          params.absenceId,
          body,
        ),
        viewer,
      );
      set.status = result.status;
      return result.body;
    },
    { org: feature, body: AbsenceModel.absence },
  )
  .delete(
    "/:absenceId",
    async ({ params, viewer, set }) => {
      const result = resultForViewer(
        await removeAbsence(viewer.organizationId, viewer, params.absenceId),
        viewer,
      );
      set.status = result.status;
      return result.body;
    },
    { org: feature },
  )
  .post(
    "/:absenceId/review",
    async ({ body, params, viewer, set }) => {
      const result = await reviewAbsence(
        viewer.organizationId,
        viewer,
        params.absenceId,
        body,
      );
      set.status = result.status;
      return result.body;
    },
    {
      org: { admin: "approve or reject absences", feature: "absences" },
      body: AbsenceModel.review,
    },
  )
  .post(
    "/:absenceId/messages",
    async ({ body, params, viewer }) => ({
      message: await postAbsenceMessage(
        viewer.organizationId,
        viewer,
        params.absenceId,
        body.body,
      ),
    }),
    { org: feature, body: AbsenceModel.message },
  );
