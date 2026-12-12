import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { fetchRoleMapping, saveRoleMapping } from "../lib/api";
import { optionalText } from "../lib/form";
import { keys } from "../lib/queries";
import { useOrg } from "../org/context";
import {
  Button,
  EmptyState,
  Field,
  FormActions,
  FormGrid,
  Input,
  Notice,
  Panel,
} from "./ui";

/**
 * Maps identity provider groups to the owner and administrator roles; owners
 * only. While a mapping is set, roles can't be changed in the app.
 */
export function RoleMappingPanel() {
  const { org, saving, runMembershipChange } = useOrg();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["role-mapping", org],
    queryFn: () => fetchRoleMapping(org),
  });
  const settings = query.data;
  const mapping = settings?.mapping ?? null;

  function save(next: {
    ownerGroup: string | null;
    adminGroup: string | null;
  }) {
    void runMembershipChange(
      async () => {
        const saved = await saveRoleMapping(org, next);
        queryClient.setQueryData(["role-mapping", org], {
          ...settings,
          mapping: saved.mapping,
        });
        await queryClient.invalidateQueries({ queryKey: keys.audit(org) });
        return saved;
      },
      next.ownerGroup
        ? "Roles now follow identity provider groups."
        : "Roles are managed in the app again.",
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const ownerGroup = optionalText(data, "ownerGroup");
    const adminGroup = optionalText(data, "adminGroup");
    if (
      !mapping &&
      ownerGroup &&
      !window.confirm(
        "Roles will follow identity provider groups: everyone's role is set from their groups at their latest sign-in, and people who haven't signed in since become team members until they do. Roles can't be changed in the app while this is on. Continue?",
      )
    )
      return;
    save({ ownerGroup, adminGroup });
  }

  return (
    <Panel
      title="Roles from identity provider groups"
      subtitle="Let your identity provider decide who owns and administers this organization. Roles are updated at each sign-in."
    >
      {!settings ? (
        <EmptyState>Loading group settings…</EmptyState>
      ) : !settings.oidcConfigured && !mapping ? (
        <EmptyState>
          Group roles need organization sign-in (OIDC) to be set up.
        </EmptyState>
      ) : (
        <form aria-label="Group role mapping" onSubmit={submit}>
          <FormGrid columns={2}>
            {mapping && (
              <Notice>
                Roles follow groups. Role changes and ownership transfers in the
                app are turned off.
              </Notice>
            )}
            <Field
              label="Owner group"
              hint="Members of this group own the organization. Leave empty to manage roles in the app."
            >
              <Input
                name="ownerGroup"
                maxLength={200}
                defaultValue={mapping?.ownerGroup ?? ""}
                key={mapping?.ownerGroup ?? ""}
                autoComplete="off"
              />
            </Field>
            <Field
              label="Administrator group"
              hint="Optional. Everyone else on the roster is a team member."
            >
              <Input
                name="adminGroup"
                maxLength={200}
                defaultValue={mapping?.adminGroup ?? ""}
                key={mapping?.adminGroup ?? ""}
                autoComplete="off"
              />
            </Field>
            <Notice>
              Groups are read from the “{settings.groupsClaim}” claim.{" "}
              {settings.yourGroups === null
                ? "Sign in again to record your own groups."
                : settings.yourGroups.length
                  ? `Your groups at your latest sign-in: ${settings.yourGroups.join(", ")}.`
                  : "Your latest sign-in reported no groups."}
            </Notice>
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
              <Button variant="primary" type="submit" disabled={saving}>
                Save group roles
              </Button>
            </FormActions>
          </FormGrid>
        </form>
      )}
    </Panel>
  );
}
