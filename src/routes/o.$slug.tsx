import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import {
	CenteredCard,
	FormError,
	PageMessage,
	TextLink,
} from "../components/ui";
import { fetchOrganization, HttpError } from "../lib/api";
import { sessionQuery } from "../lib/session";
import { OrgApp } from "../org/OrgApp";

export const Route = createFileRoute("/o/$slug")({
	ssr: false,
	component: OrganizationPage,
});

function OrganizationPage() {
	const { slug } = Route.useParams();
	const organization = useQuery({
		queryKey: ["organization", slug],
		queryFn: () => fetchOrganization(slug),
		retry: (count, error) =>
			!(error instanceof HttpError && error.status < 500) && count < 1,
	});
	const session = useQuery(sessionQuery);
	const today = new Date().toISOString().slice(0, 10);
	if (organization.isPending || session.isPending)
		return <PageMessage>Loading maintenance plan…</PageMessage>;
	const { error } = organization;
	if (error instanceof HttpError && error.status === 401)
		return <Navigate to="/" replace />;
	if (error || !organization.data)
		return (
			<CenteredCard title="Organization unavailable">
				<FormError>
					{error instanceof HttpError && error.status === 404
						? "This organization doesn’t exist or you’re not a member of it."
						: error instanceof Error
							? error.message
							: "Unable to load the maintenance plan."}
				</FormError>
				<TextLink to="/" search={{ choose: true }}>
					Choose another organization
				</TextLink>
			</CenteredCard>
		);
	return (
		<OrgApp
			// Remount when switching organizations so no state leaks between them
			// (keyed by id, so changing the web address keeps the page as is).
			key={organization.data.viewer.organizationId}
			initialState={organization.data.state}
			today={today}
			viewer={organization.data.viewer}
			organizations={session.data?.organizations ?? []}
		/>
	);
}
