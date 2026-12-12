import { type Static, Type } from "@sinclair/typebox";
import { featureValues } from "../features";
import type { RoleMapping } from "../role-mapping";
import { SLUG_MAX_LENGTH, SLUG_PATTERN } from "../slug";
import type { MaintenanceState, OrganizationSummary } from "../types";
import { id, nullable, oneOf } from "./primitives";

const name = Type.String({ minLength: 1, maxLength: 100 });
const group = Type.String({ minLength: 1, maxLength: 200 });
const features = Type.Array(oneOf(featureValues), {
  maxItems: featureValues.length,
  uniqueItems: true,
});

/** Request schemas of `/api/orgs` and `/api/orgs/:org`. */
export const OrganizationModel = {
  name: Type.Object({ name }),
  update: Type.Object(
    {
      name: Type.Optional(name),
      slug: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: SLUG_MAX_LENGTH,
          pattern: SLUG_PATTERN,
        }),
      ),
    },
    { minProperties: 1 },
  ),
  role: Type.Object({ role: oneOf(["admin", "member"]) }),
  transfer: Type.Object({ memberId: id }),
  roleMapping: Type.Object({
    ownerGroup: nullable(group),
    adminGroup: nullable(group),
  }),
  features: Type.Object({ features }),
  memberFeatures: Type.Object({ enabled: features, disabled: features }),
} as const;

export type OrganizationUpdate = Static<typeof OrganizationModel.update>;
export type RoleMappingInput = Static<typeof OrganizationModel.roleMapping>;

/** `GET /api/orgs` */
export interface OrganizationsResponse {
  organizations: OrganizationSummary[];
}

/** `POST /api/orgs` */
export interface CreatedOrganizationResponse {
  organization: OrganizationSummary;
}

/** `PATCH /api/orgs/:org` */
export interface OrganizationUpdateResponse {
  id: string;
  name: string;
  slug: string;
}

/** `PUT` and `DELETE /api/orgs/:org/logo` */
export interface LogoResponse {
  logoFileId: string | null;
}

/** `GET /api/orgs/:org/role-mapping` */
export interface RoleMappingSettings {
  mapping: RoleMapping | null;
  /** Group roles need organization sign-in (OIDC or SAML). */
  ssoConfigured: boolean;
  /** The OIDC claim or SAML attribute the server reads groups from. */
  groupsClaim: string;
  /** The viewer's groups at their latest sign-in; null if none was recorded. */
  yourGroups: string[] | null;
}

/** `PUT /api/orgs/:org/role-mapping` */
export interface RoleMappingResponse {
  mapping: RoleMapping | null;
  state: MaintenanceState;
}
