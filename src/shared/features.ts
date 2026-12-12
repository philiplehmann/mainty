/**
 * Parts of the app an organization can switch on or off. Members, the
 * organization settings and the audit log are always there.
 */
export const featureValues = [
  "planning",
  "teams",
  "absences",
  "time",
  "projects",
  "expenses",
] as const;

export type Feature = (typeof featureValues)[number];

export const featureInfo: Record<
  Feature,
  { label: string; description: string; requires?: Feature }
> = {
  planning: {
    label: "Maintenance plan",
    description:
      "Recurring tasks, groups and rotations, the weekly plan and upcoming tasks.",
  },
  teams: {
    label: "Teams",
    description: "Teams that share absences in their calendars.",
  },
  absences: {
    label: "Absences",
    description: "Absence requests and approvals, and holiday balances.",
  },
  time: {
    label: "Time tracking",
    description: "Timers, time entries and overtime.",
  },
  projects: {
    label: "Projects",
    description:
      "Projects and tasks to book time to, with GitHub and Jira integrations.",
    requires: "time",
  },
  expenses: {
    label: "Expenses",
    description: "Expense claims, receipts, reports and bank details.",
  },
};

/**
 * A member's exceptions to the organization's features: `enabled` turns a
 * feature on for them although the organization has it off, `disabled` the
 * other way round.
 */
export interface FeatureOverrides {
  enabled: Feature[];
  disabled: Feature[];
}

export const noOverrides: FeatureOverrides = { enabled: [], disabled: [] };

/** What an administrator sees and edits under Organization → Features. */
export interface FeatureSettings {
  features: Feature[];
  /** Members with at least one override, by team member id. */
  overrides: Record<string, FeatureOverrides>;
}

/** Known features only, in the canonical order, without duplicates. */
export function normalizeFeatures(values: readonly string[]): Feature[] {
  return featureValues.filter((feature) => values.includes(feature));
}

/** Drops features whose prerequisite is missing, e.g. projects without time tracking. */
function withPrerequisites(features: Feature[]): Feature[] {
  return features.filter((feature) => {
    const required = featureInfo[feature].requires;
    return !required || features.includes(required);
  });
}

/** The features one member has: the organization's, changed by their overrides. */
export function memberFeatures(
  organization: readonly Feature[],
  overrides: FeatureOverrides = noOverrides,
): Feature[] {
  return withPrerequisites(
    featureValues.filter((feature) =>
      overrides.disabled.includes(feature)
        ? false
        : overrides.enabled.includes(feature) || organization.includes(feature),
    ),
  );
}

/**
 * The features the viewer can use. Administrators also get every feature some
 * active member has, so they can review and correct that member's records.
 */
export function viewerFeatures(
  isAdmin: boolean,
  organization: readonly Feature[],
  own: FeatureOverrides,
  others: readonly FeatureOverrides[],
): Feature[] {
  const mine = memberFeatures(organization, own);
  if (!isAdmin) return mine;
  const used = new Set<Feature>(mine);
  for (const overrides of others)
    for (const feature of memberFeatures(organization, overrides))
      used.add(feature);
  return featureValues.filter((feature) => used.has(feature));
}

/** Known features only, without duplicates; a feature both on and off is off. */
export function normalizeOverrides(overrides: {
  enabled: readonly string[];
  disabled: readonly string[];
}): FeatureOverrides {
  const disabled = normalizeFeatures(overrides.disabled);
  return {
    enabled: normalizeFeatures(overrides.enabled).filter(
      (feature) => !disabled.includes(feature),
    ),
    disabled,
  };
}
