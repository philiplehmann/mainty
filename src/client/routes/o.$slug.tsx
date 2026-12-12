import { useSuspenseQuery } from "@tanstack/react-query";
import {
  createFileRoute,
  type ErrorComponentProps,
  redirect,
} from "@tanstack/react-router";
import { localDateISO } from "../../shared/dates";
import {
  CenteredCard,
  FormError,
  PageMessage,
  TextLink,
} from "../components/ui";
import { HttpError } from "../lib/api";
import { organizationQuery, sessionQuery } from "../lib/queries";
import { OrgApp } from "../org/OrgApp";

export const Route = createFileRoute("/o/$slug")({
  ssr: false,
  /**
   * Loads the organization before any page inside it, so child routes can
   * check the viewer's role in their own `beforeLoad`.
   */
  beforeLoad: async ({ context, params }) => {
    try {
      const organization = await context.queryClient.ensureQueryData(
        organizationQuery(params.slug),
      );
      return { viewer: organization.viewer };
    } catch (error) {
      if (error instanceof HttpError && error.status === 401)
        throw redirect({ to: "/", replace: true });
      throw error;
    }
  },
  loader: ({ context }) => context.queryClient.ensureQueryData(sessionQuery),
  pendingComponent: () => <PageMessage>Loading maintenance plan…</PageMessage>,
  errorComponent: OrganizationError,
  component: OrganizationPage,
});

function OrganizationPage() {
  const { slug } = Route.useParams();
  const { data: organization } = useSuspenseQuery(organizationQuery(slug));
  const { data: session } = useSuspenseQuery(sessionQuery);
  // The browser's local day, which is also what the timer records.
  const today = localDateISO();
  return (
    <OrgApp
      // Remount when switching organizations so no state leaks between them
      // (keyed by id, so changing the web address keeps the page as is).
      key={organization.viewer.organizationId}
      initialState={organization.state}
      today={today}
      viewer={organization.viewer}
      organizations={session.organizations}
    />
  );
}

function OrganizationError({ error }: ErrorComponentProps) {
  return (
    <CenteredCard title="Organization unavailable">
      <FormError testId="org-unavailable-error">
        {error instanceof HttpError && error.status === 404
          ? "This organization doesn’t exist or you’re not a member of it."
          : (error instanceof Error && error.message) ||
            "Unable to load the maintenance plan."}
      </FormError>
      <TextLink to="/" search={{ choose: true }}>
        Choose another organization
      </TextLink>
    </CenteredCard>
  );
}
