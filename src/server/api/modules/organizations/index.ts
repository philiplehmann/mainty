import { Elysia } from "elysia";
import { isValidSlug } from "../../../../shared/slug";
import {
  changeOrganizationSlug,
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
    "/:org",
    async ({ body, viewer, status }) => {
      const actor = actorOf(viewer);
      const name = body.name?.trim() ?? viewer.organizationName;
      if (!name) return status(400, nameRequired);
      const slug = body.slug ?? viewer.organizationSlug;
      if (!isValidSlug(slug))
        return status(400, {
          error:
            "Use lowercase letters, digits and single hyphens for the web address.",
        });
      if (!(await changeOrganizationSlug(viewer.organizationId, actor, slug)))
        return status(409, { error: "That web address is already taken." });
      await renameOrganization(viewer.organizationId, actor, name);
      return { id: viewer.organizationId, name, slug };
    },
    {
      org: { admin: "change the organization's name or web address" },
      body: OrganizationModel.update,
    },
  )
  .delete(
    "/:org",
    async ({ viewer }) => {
      await deleteOrganization(viewer.organizationId);
      return { deleted: true };
    },
    { org: { owner: "delete the organization" } },
  )
  .put(
    "/:org/members/:memberId/role",
    async ({ body, params, viewer, status }) => {
      if (
        !(await setMemberRole(
          viewer.organizationId,
          actorOf(viewer),
          params.memberId,
          body.role,
        ))
      )
        return status(404, {
          error:
            "Team member not found, or they own the organization. Transfer ownership to change the owner's role.",
        });
      return { state: await loadState(viewer.organizationId) };
    },
    { org: { admin: "change roles" }, body: OrganizationModel.role },
  )
  .post(
    "/:org/transfer-ownership",
    async ({ body, viewer, status }) => {
      const error = await transferOwnership(
        viewer.organizationId,
        actorOf(viewer),
        body.memberId,
      );
      if (error) return status(400, { error });
      return { state: await loadState(viewer.organizationId) };
    },
    {
      org: { owner: "transfer ownership" },
      body: OrganizationModel.transfer,
    },
  );
