import { and, eq } from "drizzle-orm";
import {
  type Feature,
  type FeatureOverrides,
  type FeatureSettings,
  featureInfo,
  memberFeatures,
  normalizeFeatures,
  normalizeOverrides,
} from "../../shared/features";
import type { Actor } from "../../shared/types";
import { recordAudit } from "./audit";
import { db } from "./connection";
import { organizations, teamMembers } from "./schema";

function labels(features: readonly Feature[]): string {
  return features.length
    ? features.map((feature) => featureInfo[feature].label).join(", ")
    : "none";
}

/** The organization's features and every member's overrides; for administrators. */
export async function getFeatureSettings(
  orgId: string,
): Promise<FeatureSettings> {
  const [organization] = await db
    .select({ features: organizations.features })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  const members = await db
    .select({
      id: teamMembers.id,
      enabled: teamMembers.enabledFeatures,
      disabled: teamMembers.disabledFeatures,
    })
    .from(teamMembers)
    .where(eq(teamMembers.organizationId, orgId));
  const overrides: Record<string, FeatureOverrides> = {};
  for (const member of members) {
    const normalized = normalizeOverrides(member);
    if (normalized.enabled.length || normalized.disabled.length)
      overrides[member.id] = normalized;
  }
  return {
    features: normalizeFeatures(organization?.features ?? []),
    overrides,
  };
}

/** The features one roster entry has, e.g. for their calendar feed. */
export async function featuresOfMember(memberId: string): Promise<Feature[]> {
  const [row] = await db
    .select({
      organization: organizations.features,
      enabled: teamMembers.enabledFeatures,
      disabled: teamMembers.disabledFeatures,
    })
    .from(teamMembers)
    .innerJoin(organizations, eq(organizations.id, teamMembers.organizationId))
    .where(eq(teamMembers.id, memberId));
  return row
    ? memberFeatures(
        normalizeFeatures(row.organization),
        normalizeOverrides(row),
      )
    : [];
}

/** Chooses which features the organization's members have by default. */
export async function setOrganizationFeatures(
  orgId: string,
  actor: Actor,
  submitted: readonly string[],
): Promise<void> {
  const features = normalizeFeatures(submitted);
  await db.transaction(async (tx) => {
    const [previous] = await tx
      .select({ features: organizations.features })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .for("update");
    if (!previous) return;
    const before = normalizeFeatures(previous.features);
    if (before.join() === features.join()) return;
    await tx
      .update(organizations)
      .set({ features })
      .where(eq(organizations.id, orgId));
    await recordAudit(tx, orgId, actor, [
      {
        action: "organization.features_changed",
        entityType: "organization",
        entityId: orgId,
        summary: `Set the organization's features to ${labels(features)}`,
        changes: { features: { from: before, to: features } },
      },
    ]);
  });
}

/**
 * Sets one member's exceptions to the organization's features. Returns false
 * if the member isn't on this organization's roster.
 */
export async function setMemberFeatures(
  orgId: string,
  actor: Actor,
  memberId: string,
  submitted: FeatureOverrides,
): Promise<boolean> {
  const overrides = normalizeOverrides(submitted);
  return db.transaction(async (tx) => {
    const [previous] = await tx
      .select({
        name: teamMembers.name,
        enabled: teamMembers.enabledFeatures,
        disabled: teamMembers.disabledFeatures,
      })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.organizationId, orgId),
          eq(teamMembers.id, memberId),
        ),
      )
      .for("update");
    if (!previous) return false;
    const before = normalizeOverrides(previous);
    if (
      before.enabled.join() === overrides.enabled.join() &&
      before.disabled.join() === overrides.disabled.join()
    )
      return true;
    await tx
      .update(teamMembers)
      .set({
        enabledFeatures: overrides.enabled,
        disabledFeatures: overrides.disabled,
      })
      .where(eq(teamMembers.id, memberId));
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (before.enabled.join() !== overrides.enabled.join())
      changes.enabledFeatures = { from: before.enabled, to: overrides.enabled };
    if (before.disabled.join() !== overrides.disabled.join())
      changes.disabledFeatures = {
        from: before.disabled,
        to: overrides.disabled,
      };
    await recordAudit(tx, orgId, actor, [
      {
        action: "member.features_changed",
        entityType: "member",
        entityId: memberId,
        summary: `Changed the features of ${previous.name} (on: ${labels(overrides.enabled)}; off: ${labels(overrides.disabled)})`,
        changes,
      },
    ]);
    return true;
  });
}
