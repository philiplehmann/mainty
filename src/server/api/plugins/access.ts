import { Elysia } from "elysia";
import type { Viewer } from "../../../shared/types";
import { getAuthSession } from "../../auth";
import { findMembership } from "../../db/organizations";
import { appOrigin } from "../utils/origin";

/** What a route needs from the viewer beyond membership, with the denied action. */
type OrgRequirement = true | { admin: string } | { owner: string };

function isCrossOriginChange(request: Request): boolean {
  if (request.method === "GET" || request.method === "HEAD") return false;
  const origin = request.headers.get("origin");
  return Boolean(origin) && origin !== appOrigin();
}

const crossOriginError = { error: "Cross-origin changes are not allowed." };
const signInError = { error: "Sign in to use the planner." };

/**
 * Request-dependent access checks as macros. Changes (non-GET requests) from
 * another origin are rejected before authentication.
 *
 * - `signedIn: true` resolves `user`.
 * - `org: true | { admin } | { owner }` resolves the `viewer` for the
 *   organization whose slug is `:org`; non-members get a 404, and members
 *   without the required role a 403. Handlers use `viewer.organizationId`.
 */
export const access = new Elysia({ name: "access" }).macro({
  signedIn: {
    async resolve({ request, status }) {
      if (isCrossOriginChange(request)) return status(403, crossOriginError);
      const session = await getAuthSession(request.headers);
      if (!session) return status(401, signInError);
      return { user: session.user };
    },
  },
  org: (requirement: OrgRequirement) => ({
    async resolve({ request, params, status }) {
      if (isCrossOriginChange(request)) return status(403, crossOriginError);
      const session = await getAuthSession(request.headers);
      if (!session) return status(401, signInError);
      const { user } = session;
      // Only used on routes under /api/orgs/:org.
      const { org = "" } = params as { org?: string };
      const membership = await findMembership(user.id, org);
      if (!membership) return status(404, { error: "Organization not found." });
      const viewer: Viewer = {
        userId: user.id,
        name: user.name,
        email: user.email,
        organizationId: membership.id,
        organizationSlug: membership.slug,
        organizationName: membership.organizationName,
        organizationCurrency: membership.currency,
        organizationCurrencies: membership.currencies,
        teamMemberId: membership.teamMemberId,
        role: membership.role,
        isAdmin: membership.role !== "member",
        rolesFromGroups: membership.rolesFromGroups,
      };
      if (requirement !== true) {
        if ("owner" in requirement && viewer.role !== "owner")
          return status(403, {
            error: `Only the owner may ${requirement.owner}.`,
          });
        if ("admin" in requirement && !viewer.isAdmin)
          return status(403, {
            error: `Only organization administrators may ${requirement.admin}.`,
          });
      }
      return { viewer };
    },
  }),
});
