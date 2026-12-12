import { t } from "elysia";
import { featureValues } from "../../../../shared/features";
import { SLUG_MAX_LENGTH, SLUG_PATTERN } from "../../../../shared/slug";
import { id, oneOf } from "../../utils/schema";

const name = t.String({ minLength: 1, maxLength: 100 });
const group = t.String({ minLength: 1, maxLength: 200 });
const features = t.Array(t.UnionEnum(featureValues), {
  maxItems: featureValues.length,
  uniqueItems: true,
});

export const OrganizationModel = {
  name: t.Object({ name }),
  update: t.Object(
    {
      name: t.Optional(name),
      slug: t.Optional(
        t.String({
          minLength: 1,
          maxLength: SLUG_MAX_LENGTH,
          pattern: SLUG_PATTERN,
        }),
      ),
    },
    { minProperties: 1 },
  ),
  role: t.Object({ role: oneOf(["admin", "member"]) }),
  transfer: t.Object({ memberId: id }),
  roleMapping: t.Object({
    ownerGroup: t.Union([group, t.Null()]),
    adminGroup: t.Union([group, t.Null()]),
  }),
  features: t.Object({ features }),
  memberFeatures: t.Object({ enabled: features, disabled: features }),
} as const;
