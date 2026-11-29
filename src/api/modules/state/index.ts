import { Elysia } from "elysia";
import { loadState } from "../../../db/repository";
import type { MaintenanceState } from "../../../types";
import { access } from "../../plugins/access";
import { StateModel } from "./model";
import { saveSubmittedState } from "./service";

export const state = new Elysia({ prefix: "/api/orgs/:orgId" })
	.use(access)
	.get(
		"/state",
		async ({ params, viewer }) => ({
			state: await loadState(params.orgId),
			viewer,
		}),
		{ org: true },
	)
	.put(
		"/state",
		async ({ body, params, viewer, set }) => {
			const result = await saveSubmittedState(
				params.orgId,
				body as MaintenanceState,
				viewer,
			);
			set.status = result.status;
			return result.body;
		},
		{ org: true, body: StateModel.state },
	);
