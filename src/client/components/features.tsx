import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  type Feature,
  type FeatureOverrides,
  type FeatureSettings,
  featureInfo,
  featureValues,
  memberFeatures,
  noOverrides,
} from "../../shared/features";
import {
  fetchFeatureSettings,
  saveMemberFeatures,
  saveOrganizationFeatures,
} from "../lib/api";
import { keys } from "../lib/queries";
import { useOrg } from "../org/context";
import {
  Badge,
  Button,
  Checkbox,
  DetailList,
  EmptyState,
  FormActions,
  FormGrid,
  Hint,
  Panel,
  Select,
} from "./ui";

function useFeatureSettings() {
  const { org } = useOrg();
  return useQuery({
    queryKey: ["features", org],
    queryFn: () => fetchFeatureSettings(org),
  });
}

/**
 * Saves feature settings and reloads the viewer: an administrator's own pages
 * follow the features members have.
 */
function useSaveFeatures() {
  const { org, state, runMembershipChange } = useOrg();
  const queryClient = useQueryClient();
  return (request: () => Promise<FeatureSettings>, message: string) =>
    runMembershipChange(async () => {
      queryClient.setQueryData(["features", org], await request());
      await queryClient.invalidateQueries({ queryKey: keys.audit(org) });
      return { state };
    }, message);
}

/** The features members have unless their page says otherwise; administrators. */
export function OrganizationFeaturesPanel() {
  const { org, saving } = useOrg();
  const query = useFeatureSettings();
  const save = useSaveFeatures();
  const saved = query.data?.features;
  const [draft, setDraft] = useState<Feature[] | null>(null);
  const chosen = draft ?? saved ?? [];
  const overridden = Object.keys(query.data?.overrides ?? {}).length;
  const toggle = (feature: Feature, on: boolean) =>
    setDraft(
      featureValues.filter((candidate) =>
        candidate === feature ? on : chosen.includes(candidate),
      ),
    );
  return (
    <Panel
      title="Features"
      subtitle="Choose what members see in this organization. Turn features on or off for single people on their member page."
    >
      {!saved ? (
        <EmptyState>
          {query.isError ? "Could not load the features." : "Loading features…"}
        </EmptyState>
      ) : (
        <form
          aria-label="Organization features"
          onSubmit={(event) => {
            event.preventDefault();
            void save(
              () => saveOrganizationFeatures(org, chosen),
              "Features saved.",
            ).then((ok) => ok && setDraft(null));
          }}
        >
          <FormGrid columns={2}>
            {featureValues.map((feature) => {
              const info = featureInfo[feature];
              const missing = info.requires && !chosen.includes(info.requires);
              return (
                <Checkbox
                  key={feature}
                  name="features"
                  value={feature}
                  label={info.label}
                  hint={
                    missing
                      ? `${info.description} Needs ${featureInfo[info.requires as Feature].label.toLowerCase()}.`
                      : info.description
                  }
                  checked={chosen.includes(feature)}
                  onChange={(event) =>
                    toggle(feature, event.currentTarget.checked)
                  }
                />
              );
            })}
            <FormActions>
              {overridden > 0 && (
                <Hint className="mr-auto self-center">
                  {overridden === 1
                    ? "1 person has their own settings."
                    : `${overridden} people have their own settings.`}
                </Hint>
              )}
              {draft && (
                <Button disabled={saving} onClick={() => setDraft(null)}>
                  Discard
                </Button>
              )}
              <Button
                variant="primary"
                type="submit"
                disabled={saving || !draft}
              >
                Save features
              </Button>
            </FormActions>
          </FormGrid>
        </form>
      )}
    </Panel>
  );
}

type Choice = "default" | "on" | "off";

function choiceOf(overrides: FeatureOverrides, feature: Feature): Choice {
  if (overrides.disabled.includes(feature)) return "off";
  if (overrides.enabled.includes(feature)) return "on";
  return "default";
}

/** One person's exceptions to the organization's features; administrators. */
export function MemberFeaturesPanel({
  memberId,
  name,
}: {
  memberId: string;
  name: string;
}) {
  const { org, saving } = useOrg();
  const query = useFeatureSettings();
  const save = useSaveFeatures();
  const settings = query.data;
  const overrides = settings?.overrides[memberId] ?? noOverrides;
  const effective = settings
    ? memberFeatures(settings.features, overrides)
    : [];

  function change(feature: Feature, choice: Choice) {
    const next: FeatureOverrides = {
      enabled: overrides.enabled.filter((item) => item !== feature),
      disabled: overrides.disabled.filter((item) => item !== feature),
    };
    if (choice === "on") next.enabled.push(feature);
    if (choice === "off") next.disabled.push(feature);
    void save(
      () => saveMemberFeatures(org, memberId, next),
      `Features of ${name} saved.`,
    );
  }

  return (
    <Panel
      title="Features"
      subtitle={`What ${name} sees. “Organization” follows the organization's settings.`}
    >
      {!settings ? (
        <EmptyState>
          {query.isError ? "Could not load the features." : "Loading features…"}
        </EmptyState>
      ) : (
        <DetailList
          items={featureValues.map((feature) => {
            const info = featureInfo[feature];
            const byDefault = settings.features.includes(feature);
            const has = effective.includes(feature);
            const blocked = !has && choiceOf(overrides, feature) !== "off";
            return {
              label: info.label,
              value: (
                <>
                  {blocked && info.requires && (
                    <Badge tone="amber">
                      Needs {featureInfo[info.requires].label.toLowerCase()}
                    </Badge>
                  )}
                  <Select
                    size="sm"
                    aria-label={`${info.label} for ${name}`}
                    value={choiceOf(overrides, feature)}
                    disabled={saving}
                    onChange={(event) =>
                      change(feature, event.currentTarget.value as Choice)
                    }
                    className="w-auto"
                  >
                    <option value="default">
                      Organization ({byDefault ? "on" : "off"})
                    </option>
                    <option value="on">On</option>
                    <option value="off">Off</option>
                  </Select>
                </>
              ),
            };
          })}
        />
      )}
    </Panel>
  );
}
