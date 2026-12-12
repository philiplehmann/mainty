import { useStore } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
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
  const query = useFeatureSettings();
  const saved = query.data?.features;
  const overridden = Object.keys(query.data?.overrides ?? {}).length;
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
        <OrganizationFeaturesForm saved={saved} overridden={overridden} />
      )}
    </Panel>
  );
}

function OrganizationFeaturesForm({
  saved,
  overridden,
}: {
  saved: Feature[];
  /** How many people have their own settings. */
  overridden: number;
}) {
  const { org, saving } = useOrg();
  const save = useSaveFeatures();
  const form = useAppForm({
    defaultValues: { features: saved },
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.OrganizationModel.features,
        (values: { features: Feature[] }) => values,
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: async ({ value, formApi }) => {
      const ok = await save(
        () => saveOrganizationFeatures(org, value.features),
        "Features saved.",
      );
      if (ok) formApi.reset(value);
    },
  });
  const changed = useStore(form.store, (state) => state.isDirty);
  return (
    <form
      aria-label="Organization features"
      noValidate
      onSubmit={submitForm(form)}
    >
      <FormGrid columns={2}>
        <form.Field name="features">
          {(field) => {
            const chosen = field.state.value;
            return featureValues.map((feature) => {
              const info = featureInfo[feature];
              const missing = info.requires && !chosen.includes(info.requires);
              return (
                <Checkbox
                  key={feature}
                  data-testid={`org-feature-${feature}`}
                  name="features"
                  value={feature}
                  label={info.label}
                  hint={
                    missing
                      ? `${info.description} Needs ${featureInfo[info.requires as Feature].label.toLowerCase()}.`
                      : info.description
                  }
                  checked={chosen.includes(feature)}
                  onChange={(event) => {
                    const on = event.currentTarget.checked;
                    field.handleChange(
                      featureValues.filter((candidate) =>
                        candidate === feature ? on : chosen.includes(candidate),
                      ),
                    );
                  }}
                />
              );
            });
          }}
        </form.Field>
        <form.AppForm>
          <form.FormErrors />
          <FormActions>
            {overridden > 0 && (
              <Hint className="mr-auto self-center">
                {overridden === 1
                  ? "1 person has their own settings."
                  : `${overridden} people have their own settings.`}
              </Hint>
            )}
            {changed && (
              <Button disabled={saving} onClick={() => form.reset()}>
                Discard
              </Button>
            )}
            <form.SubmitButton
              disabled={saving || !changed}
              testId="org-features-save"
            >
              Save features
            </form.SubmitButton>
          </FormActions>
        </form.AppForm>
      </FormGrid>
    </form>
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
                    data-testid={`member-feature-${feature}`}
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
