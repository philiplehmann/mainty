import { Elysia } from "elysia";
import { loadState } from "../../../db/repository";
import type { WorkSchedule } from "../../../types";
import { access } from "../../plugins/access";
import { actorOf } from "../state/service";
import { TeamModel } from "./model";
import { addMember, setSchedule, unlinkMember } from "./service";

export const team = new Elysia({ prefix: "/api/orgs/:orgId/team" })
	.use(access)
	.post(
		"",
		async ({ body, params, viewer, set }) => {
			const result = await addMember(params.orgId, actorOf(viewer), {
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
			const result = await setSchedule(
				params.orgId,
				actorOf(viewer),
				params.memberId,
				body as WorkSchedule,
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
				params.orgId,
				actorOf(viewer),
				params.memberId,
			);
			if (failure) return status(failure.status, { error: failure.error });
			return { state: await loadState(params.orgId) };
		},
		{ org: { admin: "unlink team accounts" } },
	);
