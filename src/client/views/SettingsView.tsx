import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { isAdminRole } from "../../shared/permissions";
import { isValidSlug, SLUG_MAX_LENGTH, SLUG_PATTERN } from "../../shared/slug";
import type { MaintenanceState, Viewer } from "../../shared/types";
import { OrganizationFeaturesPanel } from "../components/features";
import {
  ExpenseCurrenciesPanel,
  FinanceSettingsPanel,
} from "../components/finance";
import { ImagePicker } from "../components/image-picker";
import { RoleMappingPanel } from "../components/role-mapping";
import {
  Badge,
  Button,
  Columns,
  FieldWithAction,
  FormActions,
  FormError,
  Hint,
  Icon,
  Input,
  Item,
  ItemList,
  Logo,
  Notice,
  PageHeader,
  Panel,
  PrefixedInput,
  Select,
} from "../components/ui";
import {
  deleteOrganization,
  fileUrl,
  removeLogo,
  transferOwnership,
  updateOrganization,
  uploadLogo,
} from "../lib/api";
import { keys } from "../lib/queries";
import { useDirtyForm } from "../lib/unsaved";
import { type ChangeOptions, useOrg } from "../org/context";
import { roleLabels } from "../org/format";

/** Organization name, address, ownership and deletion; for owners and admins. */
export function SettingsView() {
  const { org, viewer, state, saving, run, runMembershipChange, notify } =
    useOrg();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  async function changeSlug(slug: string, options: ChangeOptions) {
    const saved = await run(
      async () => {
        await updateOrganization(org, { slug });
        return { conflict: false, state };
      },
      "Web address changed.",
      options,
    );
    if (!saved) return;
    // Seed the new address so the page switches without reloading the plan.
    queryClient.setQueryData(["organization", slug], {
      state,
      viewer: { ...viewer, organizationSlug: slug },
    });
    queryClient.removeQueries({ queryKey: keys.organization(org) });
    await queryClient.invalidateQueries({ queryKey: keys.session });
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
      queryClient.removeQueries({ queryKey: keys.organization(org) });
      queryClient.removeQueries({ queryKey: keys.state(org) });
      await queryClient.invalidateQueries({ queryKey: keys.session });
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

  const admins = state.team.filter((person) =>
    isAdminRole(person.role ?? "member"),
  );
  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Organization"
        subtitle="Name, logo, web address, features, ownership and finance settings of this organization. People and their roles are managed on the member pages."
      />
      <Columns
        main={
          <>
            <OrganizationPanels
              state={state}
              viewer={viewer}
              saving={saving}
              onRename={(name, options) =>
                runMembershipChange(
                  async () => {
                    await updateOrganization(org, { name });
                    return { state };
                  },
                  "Organization renamed.",
                  options,
                )
              }
              onChangeSlug={(slug, options) => changeSlug(slug, options)}
              onTransfer={(member, options) => {
                if (
                  !window.confirm(
                    `Make ${member.name} the owner of ${viewer.organizationName}? You will stay on as an administrator.`,
                  )
                )
                  return;
                void runMembershipChange(
                  () => transferOwnership(org, member.id),
                  `${member.name} now owns the organization.`,
                  options,
                );
              }}
            />
            <LogoPanel />
            <OrganizationFeaturesPanel />
            {viewer.role === "owner" && <RoleMappingPanel />}
            {viewer.features.includes("expenses") && (
              <>
                <ExpenseCurrenciesPanel />
                <FinanceSettingsPanel />
              </>
            )}
            {viewer.role === "owner" && (
              <DeleteOrganizationPanel
                onDelete={() => void deleteCurrentOrganization()}
              />
            )}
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

/** Uploads or removes the logo shown in the navigation and organization list. */
function LogoPanel() {
  const { org, viewer, state, saving, runMembershipChange } = useOrg();
  const change =
    (request: () => Promise<unknown>, message: string) =>
    (onError: (message: string) => void) =>
      runMembershipChange(
        async () => {
          await request();
          return { state };
        },
        message,
        { onError },
      );
  return (
    <Panel
      title="Logo"
      subtitle="Shown in the navigation and the list of organizations, to everyone in this organization."
    >
      <ImagePicker
        label="Upload a logo"
        hasImage={viewer.organizationLogoFileId !== null}
        disabled={saving}
        hint="A square PNG, JPEG, WebP or GIF of up to 2 MB works best. A transparent background suits both the light and the dark parts of the app."
        preview={
          <Logo
            src={fileUrl(org, viewer.organizationLogoFileId)}
            className="h-20 w-20 rounded-2xl border border-stone-200 bg-emerald-950 text-emerald-100"
          >
            <Icon name="tasks" size={30} />
          </Logo>
        }
        onUpload={(file, onError) =>
          change(() => uploadLogo(org, file), "Logo updated.")(onError)
        }
        onRemove={change(() => removeLogo(org), "Logo removed.")}
      />
    </Panel>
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
}: {
  state: MaintenanceState;
  viewer: Viewer;
  saving: boolean;
  onRename: (name: string, options: ChangeOptions) => Promise<unknown>;
  onChangeSlug: (slug: string, options: ChangeOptions) => Promise<unknown>;
  onTransfer: (
    member: MaintenanceState["team"][number],
    options: ChangeOptions,
  ) => void;
}) {
  const [nameError, setNameError] = useState("");
  const [slugError, setSlugError] = useState("");
  const [transferError, setTransferError] = useState("");
  const nameForm = useDirtyForm();
  const slugForm = useDirtyForm();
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
            {...nameForm.formProps}
            onSubmit={(event) => {
              event.preventDefault();
              setNameError("");
              const name = String(
                new FormData(event.currentTarget).get("name") ?? "",
              ).trim();
              if (!name || name === viewer.organizationName) {
                nameForm.reset();
                return;
              }
              // Saved or not, the field shows what was typed; only a save
              // clears the unsaved-changes warning.
              void onRename(name, { onError: setNameError }).then(
                (saved) => saved && nameForm.reset(),
              );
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
            {nameError && (
              <div className="mt-2">
                <FormError>{nameError}</FormError>
              </div>
            )}
          </form>
          <form
            {...slugForm.formProps}
            onSubmit={(event) => {
              event.preventDefault();
              setSlugError("");
              const slug = String(
                new FormData(event.currentTarget).get("slug") ?? "",
              ).trim();
              if (!isValidSlug(slug)) {
                setSlugError(
                  "Use lowercase letters, digits and single hyphens.",
                );
                return;
              }
              if (slug === viewer.organizationSlug) {
                slugForm.reset();
                return;
              }
              // The page moves to the new address once it is saved.
              slugForm.reset();
              void onChangeSlug(slug, { onError: setSlugError });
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
            {slugError && (
              <div className="mt-2">
                <FormError>{slugError}</FormError>
              </div>
            )}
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
              setTransferError("");
              if (member) onTransfer(member, { onError: setTransferError });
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
            {transferError && (
              <div className="mt-2">
                <FormError>{transferError}</FormError>
              </div>
            )}
          </form>
        </Panel>
      )}
    </>
  );
}

/** The last panel on the page, so it is never mistaken for a setting. */
function DeleteOrganizationPanel({ onDelete }: { onDelete: () => void }) {
  return (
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
  );
}
