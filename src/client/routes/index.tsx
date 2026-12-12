import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import type { OrganizationSummary } from "../../shared/types";
import {
  Badge,
  Button,
  CardLink,
  CenteredCard,
  FieldWithAction,
  FormGrid,
  Hint,
  Icon,
  Input,
  Logo,
  PageMessage,
  TextLink,
} from "../components/ui";
import { createOrganization, fileUrl } from "../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { sessionQuery } from "../lib/queries";
import { roleLabels } from "../org/format";
import { SignInPage } from "../SignInPage";

export const Route = createFileRoute("/")({
  ssr: false,
  /** `choose` shows the picker even when the user belongs to one organization. */
  validateSearch: (search: Record<string, unknown>): { choose?: boolean } =>
    search.choose === true || search.choose === "true" ? { choose: true } : {},
  /** Someone in exactly one organization goes straight to it. */
  beforeLoad: async ({ context, search }) => {
    if (search.choose) return;
    const session = await context.queryClient
      .ensureQueryData(sessionQuery)
      // The page shows sign-in or the error itself.
      .catch(() => null);
    const [only] = session?.user ? session.organizations : [];
    if (only && session?.organizations.length === 1)
      throw redirect({
        to: "/o/$slug",
        params: { slug: only.slug },
        replace: true,
      });
  },
  component: IndexPage,
});

function IndexPage() {
  const { data: session, isPending, error } = useQuery(sessionQuery);
  if (isPending) return <PageMessage>Loading…</PageMessage>;
  if (error)
    return (
      <PageMessage tone="error">
        {error instanceof Error
          ? error.message
          : "Unable to load your session."}
      </PageMessage>
    );
  if (!session?.user) return <SignInPage />;
  return (
    <OrganizationPicker
      email={session.user.email}
      organizations={session.organizations}
    />
  );
}

function organizationFromForm(values: { name: string }) {
  return { name: values.name.trim() };
}

function OrganizationPicker({
  email,
  organizations,
}: {
  email: string;
  organizations: OrganizationSummary[];
}) {
  const queryClient = useQueryClient();
  const navigate = Route.useNavigate();
  const create = useMutation({
    mutationFn: createOrganization,
    onSuccess: async ({ organization }) => {
      await queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey });
      await navigate({
        to: "/o/$slug",
        params: { slug: organization.slug },
      });
    },
  });
  const form = useAppForm({
    defaultValues: { name: "" },
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.OrganizationModel.name,
        organizationFromForm,
        // The field has no room for an error; show it on the form's line.
        { fields: { name: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => create.mutate(organizationFromForm(value).name),
  });
  return (
    <CenteredCard title="Choose an organization" width="md">
      {organizations.length ? (
        <ul className="m-0 grid gap-2 p-0">
          {organizations.map((organization) => (
            <li key={organization.id} className="list-none">
              <CardLink
                to="/o/$slug"
                params={{ slug: organization.slug }}
                className="items-center"
              >
                <Logo
                  src={fileUrl(organization.slug, organization.logoFileId)}
                  className="h-9 w-9 rounded-lg bg-emerald-950 text-emerald-100"
                >
                  <Icon name="tasks" size={17} />
                </Logo>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-700">
                  {organization.name}
                </span>
                <Badge>{roleLabels[organization.role]}</Badge>
              </CardLink>
            </li>
          ))}
        </ul>
      ) : (
        <Hint>
          You don’t belong to an organization yet. Create one below, or ask an
          administrator to add <strong>{email}</strong> to theirs.
        </Hint>
      )}
      <form
        className="border-t border-stone-100 pt-4"
        noValidate
        onSubmit={submitForm(form)}
      >
        <FormGrid>
          <form.Field name="name">
            {(field) => (
              <FieldWithAction
                label="New organization"
                hint="You become its owner and can invite others by adding their email to the team."
                action={
                  <form.AppForm>
                    <form.SubmitButton
                      disabled={create.isPending}
                      testId="org-create"
                    >
                      Create
                    </form.SubmitButton>
                  </form.AppForm>
                }
              >
                <Input
                  name="name"
                  data-testid="org-create-name"
                  value={field.state.value}
                  onChange={(event) =>
                    field.handleChange(event.currentTarget.value)
                  }
                  onBlur={field.handleBlur}
                  placeholder="e.g. Facilities Zurich"
                />
              </FieldWithAction>
            )}
          </form.Field>
          <form.AppForm>
            <form.FormErrors
              error={
                create.error
                  ? create.error instanceof Error
                    ? create.error.message
                    : "The organization could not be created."
                  : undefined
              }
            />
          </form.AppForm>
        </FormGrid>
      </form>
      <div className="flex items-center justify-between gap-2">
        <TextLink to="/account" data-testid="account-link">
          Sign-in security
        </TextLink>
        <Button
          data-testid="sign-out"
          variant="ghost"
          size="sm"
          onClick={async () => {
            await fetch("/api/auth/sign-out", {
              method: "POST",
              credentials: "include",
            });
            window.location.assign("/");
          }}
        >
          Sign out
        </Button>
      </div>
    </CenteredCard>
  );
}
