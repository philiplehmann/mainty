import { Elysia } from "elysia";
import {
	createOrganization,
	deleteOrganization,
	listOrganizationsForUser,
	renameOrganization,
	setMemberRole,
	transferOwnership,
} from "../../../db/organizations";
import { loadState } from "../../../db/repository";
import { access } from "../../plugins/access";
import { actorOf } from "../state/service";
import { OrganizationModel } from "./model";

const nameRequired = { error: "Give the organization a name." };

export const organizations = new Elysia({ prefix: "/api/orgs" })
	.use(access)
	.get(
		"",
		async ({ user }) => ({
			organizations: await listOrganizationsForUser(user.id),
		}),
		{ signedIn: true },
	)
	.post(
		"",
		async ({ body, user, status }) => {
			const name = body.name.trim();
			if (!name) return status(400, nameRequired);
			return { organization: await createOrganization(name, user) };
		},
		{ signedIn: true, body: OrganizationModel.name },
	)
	.patch(
		"/:orgId",
		async ({ body, params, viewer, status }) => {
			const name = body.name.trim();
			if (!name) return status(400, nameRequired);
			await renameOrganization(params.orgId, actorOf(viewer), name);
			return { id: params.orgId, name };
		},
		{
			org: { admin: "rename the organization" },
			body: OrganizationModel.name,
		},
	)
	.delete(
		"/:orgId",
		async ({ params }) => {
			await deleteOrganization(params.orgId);
			return { deleted: true };
		},
		{ org: { owner: "delete the organization" } },
	)
	.put(
		"/:orgId/members/:memberId/role",
		async ({ body, params, viewer, status }) => {
			if (
				!(await setMemberRole(
					params.orgId,
					actorOf(viewer),
					params.memberId,
					body.role,
				))
			)
				return status(404, {
					error:
						"Team member not found, or they own the organization. Transfer ownership to change the owner's role.",
				});
			return { state: await loadState(params.orgId) };
		},
		{ org: { admin: "change roles" }, body: OrganizationModel.role },
	)
	.post(
		"/:orgId/transfer-ownership",
		async ({ body, params, viewer, status }) => {
			const error = await transferOwnership(
				params.orgId,
				actorOf(viewer),
				body.memberId,
			);
			if (error) return status(400, { error });
			return { state: await loadState(params.orgId) };
		},
		{
			org: { owner: "transfer ownership" },
			body: OrganizationModel.transfer,
		},
	);
