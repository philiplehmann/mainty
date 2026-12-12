import { Elysia, t } from "elysia";
import type { DeletedResponse } from "../../../../shared/api/common";
import {
  type CreatedOrganizationResponse,
  type LogoResponse,
  OrganizationModel,
  type OrganizationsResponse,
  type OrganizationUpdateResponse,
  type RoleMappingResponse,
  type RoleMappingSettings,
} from "../../../../shared/api/organizations";
import type { StateResponse } from "../../../../shared/api/state";
import { isValidSlug } from "../../../../shared/slug";
import { getGroupsSource, isGroupSignInConfigured } from "../../../auth";
import { actorOf } from "../../../db/audit";
import {
  getFeatureSettings,
  setMemberFeatures,
  setOrganizationFeatures,
} from "../../../db/features";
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
import {
  getRoleMapping,
  getUserGroups,
  setRoleMapping,
} from "../../../db/role-mapping";
import { access } from "../../plugins/access";
import { setLogo } from "./service";

const nameRequired = { error: "Give the organization a name." };
const rolesLocked = {
  error:
    "Roles follow identity provider groups in this organization. Change group membership in the identity provider instead.",
};

export const organizations = new Elysia({ prefix: "/api/orgs" })
  .use(access)
  .get(
    "",
    async ({ user }): Promise<OrganizationsResponse> => ({
      organizations: await listOrganizationsForUser(user.id),
    }),
    { signedIn: true },
  )
  .post(
    "",
    async ({ body, user, status }) => {
      const name = body.name.trim();
      if (!name) return status(400, nameRequired);
      return {
        organization: await createOrganization(name, user),
      } satisfies CreatedOrganizationResponse;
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
      return {
        id: viewer.organizationId,
        name,
        slug,
      } satisfies OrganizationUpdateResponse;
    },
    {
      org: { admin: "change the organization's name or web address" },
      body: OrganizationModel.update,
    },
  )
  .put(
    "/:org/logo",
    async ({ body, viewer }): Promise<LogoResponse> => ({
      logoFileId: await setLogo(
        viewer.organizationId,
        actorOf(viewer),
        body.file,
      ),
    }),
    {
      org: { admin: "change the organization's logo" },
      body: t.Object({ file: t.File() }),
    },
  )
  .delete(
    "/:org/logo",
    async ({ viewer }): Promise<LogoResponse> => ({
      logoFileId: await setLogo(viewer.organizationId, actorOf(viewer), null),
    }),
    { org: { admin: "change the organization's logo" } },
  )
  .delete(
    "/:org",
    async ({ viewer }): Promise<DeletedResponse> => {
      await deleteOrganization(viewer.organizationId);
      return { deleted: true };
    },
    { org: { owner: "delete the organization" } },
  )
  .put(
    "/:org/members/:memberId/role",
    async ({ body, params, viewer, status }) => {
      if (viewer.rolesFromGroups) return status(409, rolesLocked);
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
      return {
        state: await loadState(viewer.organizationId),
      } satisfies StateResponse;
    },
    { org: { admin: "change roles" }, body: OrganizationModel.role },
  )
  .post(
    "/:org/transfer-ownership",
    async ({ body, viewer, status }) => {
      if (viewer.rolesFromGroups) return status(409, rolesLocked);
      const failure = await transferOwnership(
        viewer.organizationId,
        actorOf(viewer),
        body.memberId,
      );
      if (failure) return status(failure.status, { error: failure.error });
      return {
        state: await loadState(viewer.organizationId),
      } satisfies StateResponse;
    },
    {
      org: { owner: "transfer ownership" },
      body: OrganizationModel.transfer,
    },
  )
  .get(
    "/:org/role-mapping",
    async ({ viewer }): Promise<RoleMappingSettings> => ({
      mapping: await getRoleMapping(viewer.organizationId),
      ssoConfigured: isGroupSignInConfigured(),
      groupsClaim: getGroupsSource(),
      yourGroups: await getUserGroups(viewer.userId),
    }),
    { org: { owner: "see how identity provider groups map to roles" } },
  )
  .put(
    "/:org/role-mapping",
    async ({ body, viewer, status }) => {
      const ownerGroup = body.ownerGroup?.trim() || null;
      const adminGroup = body.adminGroup?.trim() || null;
      if (!ownerGroup && adminGroup)
        return status(400, {
          error: "Name an owner group to map an administrator group.",
        });
      if (ownerGroup && !isGroupSignInConfigured())
        return status(400, {
          error:
            "Group roles need organization sign-in (OIDC or SAML) to be set up.",
        });
      if (ownerGroup && ownerGroup === adminGroup)
        return status(400, {
          error: "Use different groups for owners and administrators.",
        });
      // Turning the mapping on must not lock the owner out of their own organization.
      if (
        ownerGroup &&
        !(await getUserGroups(viewer.userId))?.includes(ownerGroup)
      )
        return status(400, {
          error: `Your latest sign-in didn't include the group “${ownerGroup}”. Join it in the identity provider and sign in again, so you stay owner.`,
        });
      await setRoleMapping(
        viewer.organizationId,
        actorOf(viewer),
        ownerGroup ? { ownerGroup, adminGroup } : null,
      );
      return {
        mapping: await getRoleMapping(viewer.organizationId),
        state: await loadState(viewer.organizationId),
      } satisfies RoleMappingResponse;
    },
    {
      org: { owner: "change how identity provider groups map to roles" },
      body: OrganizationModel.roleMapping,
    },
  )
  .get(
    "/:org/features",
    async ({ viewer }) => getFeatureSettings(viewer.organizationId),
    { org: { admin: "see which features members have" } },
  )
  .put(
    "/:org/features",
    async ({ body, viewer }) => {
      await setOrganizationFeatures(
        viewer.organizationId,
        actorOf(viewer),
        body.features,
      );
      return getFeatureSettings(viewer.organizationId);
    },
    {
      org: { admin: "choose the organization's features" },
      body: OrganizationModel.features,
    },
  )
  .put(
    "/:org/members/:memberId/features",
    async ({ body, params, viewer, status }) => {
      if (body.enabled.some((feature) => body.disabled.includes(feature)))
        return status(400, {
          error: "A feature can't be both on and off for the same person.",
        });
      if (
        !(await setMemberFeatures(
          viewer.organizationId,
          actorOf(viewer),
          params.memberId,
          body,
        ))
      )
        return status(404, { error: "Team member not found." });
      return getFeatureSettings(viewer.organizationId);
    },
    {
      org: { admin: "choose a member's features" },
      body: OrganizationModel.memberFeatures,
    },
  );
