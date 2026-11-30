import { Elysia } from "elysia";
import { access } from "../../plugins/access";
import { AbsenceModel } from "./model";
import { addAbsence, removeAbsence, updateAbsence } from "./service";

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
	);
