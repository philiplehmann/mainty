import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  RoleMappingInput,
  RoleMappingSettings,
} from "../../shared/api/organizations";
import type { RoleMapping } from "../../shared/role-mapping";
import { fetchRoleMapping, saveRoleMapping } from "../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { keys } from "../lib/queries";
import { useOrg } from "../org/context";
import { Button, EmptyState, FormActions, FormGrid, Notice, Panel } from "./ui";

interface RoleMappingFormValues {
  ownerGroup: string;
  adminGroup: string;
}

function roleMappingValues(mapping: RoleMapping | null): RoleMappingFormValues {
  return {
    ownerGroup: mapping?.ownerGroup ?? "",
    adminGroup: mapping?.adminGroup ?? "",
  };
}

function roleMappingFromForm(values: RoleMappingFormValues): RoleMappingInput {
  return {
    ownerGroup: values.ownerGroup.trim() || null,
    adminGroup: values.adminGroup.trim() || null,
  };
}

function adminGroupError(values: RoleMappingFormValues) {
  const { ownerGroup, adminGroup } = roleMappingFromForm(values);
  if (!ownerGroup && adminGroup)
    return "Name an owner group to map an administrator group.";
  if (ownerGroup && ownerGroup === adminGroup)
    return "Use different groups for owners and administrators.";
  return undefined;
}

/**
 * Maps identity provider groups to the owner and administrator roles; owners
 * only. While a mapping is set, roles can't be changed in the app.
 */
export function RoleMappingPanel() {
  const { org } = useOrg();
  const query = useQuery({
    queryKey: ["role-mapping", org],
    queryFn: () => fetchRoleMapping(org),
  });
  const settings = query.data;
  return (
    <Panel
      title="Roles from identity provider groups"
      subtitle="Let your identity provider decide who owns and administers this organization. Roles are updated at each sign-in."
    >
      {!settings ? (
        <EmptyState>Loading group settings…</EmptyState>
      ) : !settings.oidcConfigured && !settings.mapping ? (
        <EmptyState>
          Group roles need organization sign-in (OIDC) to be set up.
        </EmptyState>
      ) : (
        <RoleMappingForm settings={settings} />
      )}
    </Panel>
  );
}

function RoleMappingForm({ settings }: { settings: RoleMappingSettings }) {
  const { org, saving, runMembershipChange } = useOrg();
  const queryClient = useQueryClient();
  const { mapping } = settings;

  const form = useAppForm({
    defaultValues: roleMappingValues(mapping),
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.OrganizationModel.roleMapping,
        roleMappingFromForm,
        { check: (values) => ({ adminGroup: adminGroupError(values) }) },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      const next = roleMappingFromForm(value);
      if (
        !mapping &&
        next.ownerGroup &&
        !window.confirm(
          "Roles will follow identity provider groups: everyone's role is set from their groups at their latest sign-in, and people who haven't signed in since become team members until they do. Roles can't be changed in the app while this is on. Continue?",
        )
      )
        return;
      save(next);
    },
  });

  function save(next: RoleMappingInput) {
    void runMembershipChange(
      async () => {
        const saved = await saveRoleMapping(org, next);
        queryClient.setQueryData(["role-mapping", org], {
          ...settings,
          mapping: saved.mapping,
        });
        form.reset(roleMappingValues(saved.mapping));
        await queryClient.invalidateQueries({ queryKey: keys.audit(org) });
        return saved;
      },
      next.ownerGroup
        ? "Roles now follow identity provider groups."
        : "Roles are managed in the app again.",
    );
  }

  return (
    <form
      aria-label="Group role mapping"
      data-testid="role-mapping"
      noValidate
      onSubmit={submitForm(form)}
    >
      <FormGrid columns={2}>
        {mapping && (
          <Notice>
            Roles follow groups. Role changes and ownership transfers in the app
            are turned off.
          </Notice>
        )}
        <form.AppField name="ownerGroup">
          {(field) => (
            <field.TextField
              label="Owner group"
              testId="role-mapping-owner-group"
              hint="Members of this group own the organization. Leave empty to manage roles in the app."
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.AppField name="adminGroup">
          {(field) => (
            <field.TextField
              label="Administrator group"
              testId="role-mapping-admin-group"
              hint="Optional. Everyone else on the roster is a team member."
              autoComplete="off"
            />
          )}
        </form.AppField>
        <Notice testId="role-mapping-groups">
          Groups are read from the “{settings.groupsClaim}” claim.{" "}
          {settings.yourGroups === null
            ? "Sign in again to record your own groups."
            : settings.yourGroups.length
              ? `Your groups at your latest sign-in: ${settings.yourGroups.join(", ")}.`
              : "Your latest sign-in reported no groups."}
        </Notice>
        <form.AppForm>
          <FormActions>
            {mapping && (
              <Button
                disabled={saving}
                onClick={() => {
                  if (
                    window.confirm(
                      "Manage roles in the app again? Everyone keeps their current role.",
                    )
                  )
                    save({ ownerGroup: null, adminGroup: null });
                }}
              >
                Manage roles in the app
              </Button>
            )}
            <form.SubmitButton disabled={saving}>
              Save group roles
            </form.SubmitButton>
          </FormActions>
        </form.AppForm>
      </FormGrid>
    </form>
  );
}
