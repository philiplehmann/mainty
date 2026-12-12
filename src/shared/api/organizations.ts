import { Type } from "@sinclair/typebox";
import { featureValues } from "../features";
import { SLUG_MAX_LENGTH, SLUG_PATTERN } from "../slug";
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
