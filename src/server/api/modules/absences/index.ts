import { Elysia } from "elysia";
import { access } from "../../plugins/access";
import { AbsenceModel } from "./model";
import {
  addAbsence,
  listAbsenceMessages,
  postAbsenceMessage,
  removeAbsence,
  reviewAbsence,
  updateAbsence,
} from "./service";

export const absences = new Elysia({ prefix: "/api/orgs/:org/absences" })
  .use(access)
  .post(
    "",
    async ({ body, viewer, set }) => {
      const result = await addAbsence(viewer.organizationId, viewer, body);
      set.status = result.status;
      return result.body;
    },
    { org: true, body: AbsenceModel.absence },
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
    { org: true, query: AbsenceModel.messagesQuery },
  )
  .put(
    "/:absenceId",
    async ({ body, params, viewer, set }) => {
      const result = await updateAbsence(
        viewer.organizationId,
        viewer,
        params.absenceId,
        body,
      );
      set.status = result.status;
      return result.body;
    },
    { org: true, body: AbsenceModel.absence },
  )
  .delete(
    "/:absenceId",
    async ({ params, viewer, set }) => {
      const result = await removeAbsence(
        viewer.organizationId,
        viewer,
        params.absenceId,
      );
      set.status = result.status;
      return result.body;
    },
    { org: true },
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
    { org: { admin: "approve or reject absences" }, body: AbsenceModel.review },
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
    { org: true, body: AbsenceModel.message },
  );
