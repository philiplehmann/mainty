import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { isAdminRole } from "../../shared/permissions";
import { isValidSlug } from "../../shared/slug";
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
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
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
      testId="logo-panel"
      subtitle="Shown in the navigation and the list of organizations, to everyone in this organization."
    >
      <ImagePicker
        label="Upload a logo"
        testId="logo"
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

function nameFromForm(values: { name: string }) {
  return { name: values.name.trim() };
}

function slugFromForm(values: { slug: string }) {
  return { slug: values.slug.trim() };
}

function transferFromForm(values: { memberId: string }) {
  return { memberId: values.memberId };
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
  const nameGuard = useDirtyForm();
  const slugGuard = useDirtyForm();
  const isOwner = viewer.role === "owner";
  const candidates = state.team.filter(
    (person) =>
      person.active && person.accountLinked && person.role !== "owner",
  );
  const owners = state.team
    .filter((person) => person.role === "owner")
    .map((person) => person.name);

  const nameForm = useAppForm({
    defaultValues: { name: viewer.organizationName },
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.OrganizationModel.update,
        nameFromForm,
        { fields: { name: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setNameError("");
      const { name } = nameFromForm(value);
      if (name === viewer.organizationName) {
        nameGuard.reset();
        return;
      }
      // Saved or not, the field shows what was typed; only a save
      // clears the unsaved-changes warning.
      void onRename(name, { onError: setNameError }).then((saved) => {
        if (!saved) return;
        nameGuard.reset();
        nameForm.reset({ name });
      });
    },
  });

  const slugForm = useAppForm({
    defaultValues: { slug: viewer.organizationSlug },
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.OrganizationModel.update,
        slugFromForm,
        {
          fields: { slug: "" },
          check: (values) => ({
            "": isValidSlug(slugFromForm(values).slug)
              ? undefined
              : "Use lowercase letters, digits and single hyphens.",
          }),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setSlugError("");
      const { slug } = slugFromForm(value);
      if (slug === viewer.organizationSlug) {
        slugGuard.reset();
        return;
      }
      // The page moves to the new address once it is saved.
      slugGuard.reset();
      void onChangeSlug(slug, { onError: setSlugError });
    },
  });

  const transferForm = useAppForm({
    defaultValues: { memberId: candidates[0]?.id ?? "" },
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.OrganizationModel.transfer,
        transferFromForm,
        { fields: { memberId: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      const { memberId } = transferFromForm(value);
      const member = candidates.find((candidate) => candidate.id === memberId);
      setTransferError("");
      if (member) onTransfer(member, { onError: setTransferError });
    },
  });

  return (
    <>
      <Panel
        title="Name & web address"
        subtitle={`Owned by ${owners.length ? owners.join(", ") : "nobody yet"}.`}
      >
        <div className="grid gap-5">
          <form
            {...nameGuard.formProps}
            noValidate
            onSubmit={submitForm(nameForm)}
          >
            <nameForm.Field name="name">
              {(field) => (
                <FieldWithAction
                  label="Organization name"
                  action={
                    <Button
                      type="submit"
                      disabled={saving}
                      data-testid="org-rename"
                    >
                      Rename
                    </Button>
                  }
                >
                  <Input
                    name={field.name}
                    data-testid="org-name"
                    value={field.state.value}
                    onChange={(event) =>
                      field.handleChange(event.currentTarget.value)
                    }
                    onBlur={field.handleBlur}
                  />
                </FieldWithAction>
              )}
            </nameForm.Field>
            <div className="mt-2 empty:hidden">
              <nameForm.AppForm>
                <nameForm.FormErrors
                  error={nameError}
                  testId="org-name-error"
                />
              </nameForm.AppForm>
            </div>
          </form>
          <form
            {...slugGuard.formProps}
            noValidate
            onSubmit={submitForm(slugForm)}
          >
            <slugForm.Field name="slug">
              {(field) => (
                <FieldWithAction
                  label="Organization web address"
                  hint="Links using the old address stop working."
                  action={
                    <Button
                      type="submit"
                      disabled={saving}
                      data-testid="org-slug-change"
                    >
                      Change address
                    </Button>
                  }
                >
                  <PrefixedInput
                    prefix="/o/"
                    name={field.name}
                    data-testid="org-slug"
                    title="Lowercase letters, digits and single hyphens"
                    value={field.state.value}
                    onChange={(event) =>
                      field.handleChange(event.currentTarget.value)
                    }
                    onBlur={field.handleBlur}
                  />
                </FieldWithAction>
              )}
            </slugForm.Field>
            <div className="mt-2 empty:hidden">
              <slugForm.AppForm>
                <slugForm.FormErrors
                  error={slugError}
                  testId="org-slug-error"
                />
              </slugForm.AppForm>
            </div>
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
          <form noValidate onSubmit={submitForm(transferForm)}>
            <transferForm.Field name="memberId">
              {(field) => (
                <FieldWithAction
                  label="New owner"
                  hint="You stay on as an administrator. Only active members who have signed in can become owner."
                  action={
                    <Button
                      type="submit"
                      data-testid="transfer-ownership"
                      disabled={saving || !candidates.length}
                    >
                      Transfer ownership
                    </Button>
                  }
                >
                  <Select
                    name={field.name}
                    data-testid="new-owner"
                    disabled={!candidates.length}
                    value={field.state.value}
                    onChange={(event) =>
                      field.handleChange(event.currentTarget.value)
                    }
                    onBlur={field.handleBlur}
                  >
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
              )}
            </transferForm.Field>
            <div className="mt-2 empty:hidden">
              <transferForm.AppForm>
                <transferForm.FormErrors
                  error={transferError}
                  testId="transfer-ownership-error"
                />
              </transferForm.AppForm>
            </div>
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
        <Button
          variant="danger"
          data-testid="delete-organization"
          onClick={onDelete}
        >
          Delete organization
        </Button>
      </FormActions>
    </Panel>
  );
}
