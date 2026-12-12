import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { isValidSlug, SLUG_MAX_LENGTH, SLUG_PATTERN } from "../../shared/slug";
import type { MaintenanceState, Viewer } from "../../shared/types";
import { FinanceSettingsPanel } from "../components/finance";
import { RoleMappingPanel } from "../components/role-mapping";
import {
  Badge,
  Button,
  Columns,
  FieldWithAction,
  FormActions,
  Hint,
  Input,
  Item,
  ItemList,
  Notice,
  PageHeader,
  Panel,
  PrefixedInput,
  Select,
} from "../components/ui";
import {
  deleteOrganization,
  transferOwnership,
  updateOrganization,
} from "../lib/api";
import { useOrg } from "../org/context";
import { roleLabels } from "../org/format";

/** Organization name, address, ownership and deletion; for owners and admins. */
export function SettingsView() {
  const { org, viewer, state, saving, run, runMembershipChange, notify } =
    useOrg();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  async function changeSlug(slug: string) {
    const saved = await run(async () => {
      await updateOrganization(org, { slug });
      return { conflict: false, state };
    }, "Web address changed.");
    if (!saved) return;
    // Seed the new address so the page switches without reloading the plan.
    queryClient.setQueryData(["organization", slug], {
      state,
      viewer: { ...viewer, organizationSlug: slug },
    });
    queryClient.removeQueries({ queryKey: ["organization", org] });
    await queryClient.invalidateQueries({ queryKey: ["session"] });
    await navigate({
      to: "/o/$slug/settings",
      params: { slug },
      replace: true,
    });
  }

  async function deleteCurrentOrganization() {
    if (
      window.prompt(
        `This permanently deletes ${viewer.organizationName} with all its tasks, groups, teams, schedules and absences. Type the organization name to confirm.`,
      ) !== viewer.organizationName
    )
      return;
    try {
      await deleteOrganization(org);
      queryClient.removeQueries({ queryKey: ["organization", org] });
      queryClient.removeQueries({ queryKey: ["maintenance-state", org] });
      await queryClient.invalidateQueries({ queryKey: ["session"] });
      await navigate({ to: "/", search: { choose: true } });
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : "The organization could not be deleted.",
        true,
      );
    }
  }

  const admins = state.team.filter((person) => person.role !== "member");
  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Organization"
        subtitle="Name, web address, ownership and finance settings of this organization. People and their roles are managed on the member pages."
      />
      <Columns
        main={
          <>
            <OrganizationPanels
              state={state}
              viewer={viewer}
              saving={saving}
              onRename={(name) =>
                void runMembershipChange(async () => {
                  await updateOrganization(org, { name });
                  return { state };
                }, "Organization renamed.")
              }
              onChangeSlug={(slug) => void changeSlug(slug)}
              onTransfer={(member) => {
                if (
                  !window.confirm(
                    `Make ${member.name} the owner of ${viewer.organizationName}? You will stay on as an administrator.`,
                  )
                )
                  return;
                void runMembershipChange(
                  () => transferOwnership(org, member.id),
                  `${member.name} now owns the organization.`,
                );
              }}
              onDelete={() => void deleteCurrentOrganization()}
            />
            {viewer.role === "owner" && <RoleMappingPanel />}
            <FinanceSettingsPanel />
          </>
        }
        aside={
          <Panel
            title="Administrators"
            subtitle={
              viewer.rolesFromGroups
                ? "They configure the plan, review absences and expenses, and manage the roster. Roles follow identity provider groups."
                : "They configure the plan, review absences and expenses, and manage the roster. Change roles on a member's page."
            }
          >
            <ItemList label="Administrators">
              {admins.map((person) => (
                <Item
                  key={person.id}
                  icon="users"
                  meta={
                    <Badge tone="green">
                      {roleLabels[person.role ?? "member"]}
                    </Badge>
                  }
                >
                  <Link
                    to="/o/$slug/members/$memberId"
                    params={{ slug: org, memberId: person.id }}
                    className="hover:text-emerald-800 hover:underline"
                  >
                    {person.name}
                  </Link>
                </Item>
              ))}
            </ItemList>
          </Panel>
        }
      />
    </>
  );
}

/** Organization name, address, ownership and deletion; owners and admins. */
function OrganizationPanels({
  state,
  viewer,
  saving,
  onRename,
  onChangeSlug,
  onTransfer,
  onDelete,
}: {
  state: MaintenanceState;
  viewer: Viewer;
  saving: boolean;
  onRename: (name: string) => void;
  onChangeSlug: (slug: string) => void;
  onTransfer: (member: MaintenanceState["team"][number]) => void;
  onDelete: () => void;
}) {
  const isOwner = viewer.role === "owner";
  const candidates = state.team.filter(
    (person) =>
      person.active && person.accountLinked && person.role !== "owner",
  );
  const owners = state.team
    .filter((person) => person.role === "owner")
    .map((person) => person.name);
  return (
    <>
      <Panel
        title="Name & web address"
        subtitle={`Owned by ${owners.length ? owners.join(", ") : "nobody yet"}.`}
      >
        <div className="grid gap-5">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(
                new FormData(event.currentTarget).get("name") ?? "",
              ).trim();
              if (name && name !== viewer.organizationName) onRename(name);
            }}
          >
            <FieldWithAction
              label="Organization name"
              action={
                <Button type="submit" disabled={saving}>
                  Rename
                </Button>
              }
            >
              <Input
                name="name"
                required
                maxLength={100}
                defaultValue={viewer.organizationName}
                key={viewer.organizationName}
              />
            </FieldWithAction>
          </form>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const slug = String(
                new FormData(event.currentTarget).get("slug") ?? "",
              ).trim();
              if (isValidSlug(slug) && slug !== viewer.organizationSlug)
                onChangeSlug(slug);
            }}
          >
            <FieldWithAction
              label="Organization web address"
              hint="Links using the old address stop working."
              action={
                <Button type="submit" disabled={saving}>
                  Change address
                </Button>
              }
            >
              <PrefixedInput
                prefix="/o/"
                name="slug"
                required
                maxLength={SLUG_MAX_LENGTH}
                pattern={SLUG_PATTERN}
                title="Lowercase letters, digits and single hyphens"
                defaultValue={viewer.organizationSlug}
                key={viewer.organizationSlug}
              />
            </FieldWithAction>
          </form>
        </div>
      </Panel>
      {isOwner && viewer.rolesFromGroups && (
        <Panel
          title="Ownership"
          subtitle="The owner has every administrator right and can delete the organization."
        >
          <Notice>
            Ownership follows identity provider groups. To hand it over, change
            who is in the owner group.
          </Notice>
        </Panel>
      )}
      {isOwner && !viewer.rolesFromGroups && (
        <Panel
          title="Ownership"
          subtitle="The owner has every administrator right and can hand over ownership or delete the organization."
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const memberId = String(
                new FormData(event.currentTarget).get("memberId") ?? "",
              );
              const member = candidates.find(
                (candidate) => candidate.id === memberId,
              );
              if (member) onTransfer(member);
            }}
          >
            <FieldWithAction
              label="New owner"
              hint="You stay on as an administrator. Only active members who have signed in can become owner."
              action={
                <Button type="submit" disabled={saving || !candidates.length}>
                  Transfer ownership
                </Button>
              }
            >
              <Select name="memberId" required disabled={!candidates.length}>
                {candidates.length ? (
                  candidates.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))
                ) : (
                  <option value="">
                    No other active member has signed in yet
                  </option>
                )}
              </Select>
            </FieldWithAction>
          </form>
        </Panel>
      )}
      {isOwner && (
        <Panel
          title="Delete organization"
          subtitle="Removes every task, group, team, schedule, absence, time entry and expense in this organization. This can't be undone."
        >
          <FormActions divider={false}>
            <Hint className="mr-auto self-center">
              You'll be asked to type the organization name.
            </Hint>
            <Button variant="danger" onClick={onDelete}>
              Delete organization
            </Button>
          </FormActions>
        </Panel>
      )}
    </>
  );
}
