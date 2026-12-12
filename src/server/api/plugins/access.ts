import { Elysia } from "elysia";
import { type Feature, featureInfo } from "../../../shared/features";
import { canManageMember, isAdminRole } from "../../../shared/permissions";
import type { Viewer } from "../../../shared/types";
import { getAuthSession } from "../../auth";
import { findMembership } from "../../db/organizations";
import { appOrigin } from "../utils/origin";

/**
 * What a route needs from the viewer beyond membership: a role (with the
 * denied action for the error), a feature the viewer must have, and/or —
 * `member` — that a `memberId` the request names is the viewer themselves
 * unless they are an administrator (`denied` is the error).
 */
type OrgRequirement =
  | true
  | {
      admin?: string;
      owner?: string;
      feature?: Feature;
      member?: { in: "params" | "query" | "body"; denied: string };
    };

/**
 * The `memberId` the request names in `part`: undefined when it names none,
 * otherwise the raw value, which may not even be a string yet (the schema is
 * checked after access).
 */
function namedMember(part: unknown): unknown {
  return part && typeof part === "object"
    ? (part as { memberId?: unknown }).memberId
    : undefined;
}

function isCrossOriginChange(request: Request): boolean {
  if (request.method === "GET" || request.method === "HEAD") return false;
  const origin = request.headers.get("origin");
  return Boolean(origin) && origin !== appOrigin();
}

const crossOriginError = { error: "Cross-origin changes are not allowed." };
const signInError = { error: "Sign in to use the planner." };

/** What the access checks resolved, until the handler's `resolve` picks it up. */
const resolved = new WeakMap<
  Request,
  { user?: SessionUser; viewer?: Viewer }
>();

type SessionUser = NonNullable<
  Awaited<ReturnType<typeof getAuthSession>>
>["user"];

type Denial = { status: 401 | 403 | 404; error: string };

async function signedInUser(request: Request): Promise<SessionUser | Denial> {
  if (isCrossOriginChange(request)) return { status: 403, ...crossOriginError };
  const session = await getAuthSession(request.headers);
  if (!session) return { status: 401, ...signInError };
  return session.user;
}

async function orgViewer(
  request: Request,
  org: string,
  requirement: OrgRequirement,
  requestedMember: unknown,
): Promise<Viewer | Denial> {
  const user = await signedInUser(request);
  if ("status" in user) return user;
  const membership = await findMembership(user.id, org);
  if (!membership) return { status: 404, error: "Organization not found." };
  const viewer: Viewer = {
    userId: user.id,
    name: user.name,
    email: user.email,
    organizationId: membership.id,
    organizationSlug: membership.slug,
    organizationName: membership.organizationName,
    organizationLogoFileId: membership.logoFileId,
    organizationCurrency: membership.currency,
    organizationCurrencies: membership.currencies,
    teamMemberId: membership.teamMemberId,
    role: membership.role,
    isAdmin: isAdminRole(membership.role),
    rolesFromGroups: membership.rolesFromGroups,
    organizationFeatures: membership.organizationFeatures,
    features: membership.features,
    ownFeatures: membership.ownFeatures,
  };
  if (requirement === true) return viewer;
  if (requirement.feature && !viewer.features.includes(requirement.feature))
    return {
      status: 403,
      error: `${featureInfo[requirement.feature].label} is turned off for you in this organization.`,
    };
  if (requirement.owner && viewer.role !== "owner")
    return { status: 403, error: `Only the owner may ${requirement.owner}.` };
  if (requirement.admin && !viewer.isAdmin)
    return {
      status: 403,
      error: `Only organization administrators may ${requirement.admin}.`,
    };
  // Anything but the viewer's own ID is denied to team members, including
  // values the schema would reject, so a looser schema can't open a gap.
  if (
    requirement.member &&
    requestedMember !== undefined &&
    !(
      viewer.isAdmin ||
      (typeof requestedMember === "string" &&
        canManageMember(viewer, requestedMember))
    )
  )
    return { status: 403, error: requirement.member.denied };
  return viewer;
}

/**
 * Request-dependent access checks as macros. Every route checks access first,
 * then validates the request, then looks up what it changes:
 *
 * - The checks run in `transform`, which Elysia runs before schema
 *   validation, so a caller without access never learns what a valid body
 *   looks like. `resolve` then hands the result to the handler.
 * - Changes (non-GET requests) from another origin are rejected before
 *   authentication.
 * - `signedIn: true` resolves `user`.
 * - `org: true | { admin?, owner?, feature?, member? }` resolves the `viewer`
 *   for the organization whose slug is `:org`; non-members get a 404, and
 *   members without the required role or feature, or naming another member
 *   (see `OrgRequirement`), a 403. Handlers use `viewer.organizationId`.
 * - Handlers then validate the request (400), look up the records it names
 *   (404, also for records the viewer may not see), and only then refuse
 *   what depends on the record (403) or its state (409).
 */
export const access = new Elysia({ name: "access" }).macro({
  signedIn: {
    async transform({ request, status }) {
      const user = await signedInUser(request);
      if ("status" in user) throw status(user.status, { error: user.error });
      resolved.set(request, { user });
    },
    async resolve({ request }) {
      const user = resolved.get(request)?.user;
      if (!user) throw new Error("The access check did not run.");
      return { user };
    },
  },
  org: (requirement: OrgRequirement) => ({
    async transform({ request, params, query, body, status }) {
      // Only used on routes under /api/orgs/:org.
      const { org = "" } = params as { org?: string };
      const part =
        requirement !== true && requirement.member
          ? { params, query, body }[requirement.member.in]
          : undefined;
      const viewer = await orgViewer(
        request,
        org,
        requirement,
        namedMember(part),
      );
      if ("status" in viewer)
        throw status(viewer.status, { error: viewer.error });
      resolved.set(request, { viewer });
    },
    async resolve({ request }) {
      const viewer = resolved.get(request)?.viewer;
      if (!viewer) throw new Error("The access check did not run.");
      return { viewer };
    },
  }),
});
