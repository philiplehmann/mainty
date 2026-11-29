import { Elysia } from "elysia";
import { access } from "../../plugins/access";
import { AbsenceModel } from "./model";
import { addAbsence, removeAbsence, updateAbsence } from "./service";

export const absences = new Elysia({ prefix: "/api/orgs/:orgId/absences" })
	.use(access)
	.post(
		"",
		async ({ body, params, viewer, set }) => {
			const result = await addAbsence(params.orgId, viewer, body);
			set.status = result.status;
			return result.body;
		},
		{ org: true, body: AbsenceModel.absence },
	)
	.put(
		"/:absenceId",
		async ({ body, params, viewer, set }) => {
			const result = await updateAbsence(
				params.orgId,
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
				params.orgId,
				viewer,
				params.absenceId,
			);
			set.status = result.status;
			return result.body;
		},
		{ org: true },
	);
