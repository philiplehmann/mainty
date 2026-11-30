import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { App } from "../App";
import { fetchOrganization, HttpError } from "../lib/api";
import { sessionQuery } from "../lib/session";
import { getMondayISO } from "../scheduler";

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
	const initialToday = new Date().toISOString().slice(0, 10);
	if (organization.isPending || session.isPending)
		return (
			<div className="p-8 text-sm text-stone-500">
				Loading maintenance plan…
			</div>
		);
	const { error } = organization;
	if (error instanceof HttpError && error.status === 401)
		return <Navigate to="/" replace />;
	if (error || !organization.data)
		return (
			<main className="grid min-h-screen place-items-center p-6 text-center">
				<div>
					<p className="text-sm text-red-700">
						{error instanceof HttpError && error.status === 404
							? "This organization doesn’t exist or you’re not a member of it."
							: error instanceof Error
								? error.message
								: "Unable to load the maintenance plan."}
					</p>
					<Link
						to="/"
						search={{ choose: true }}
						className="mt-4 inline-block text-sm font-semibold text-emerald-800"
					>
						Choose another organization
					</Link>
				</div>
			</main>
		);
	return (
		<App
			// Remount when switching organizations so no state leaks between them
			// (keyed by id, so changing the web address keeps the page as is).
			key={organization.data.viewer.organizationId}
			initialState={organization.data.state}
			initialWeek={getMondayISO(initialToday)}
			initialToday={initialToday}
			viewer={organization.data.viewer}
			organizations={session.data?.organizations ?? []}
		/>
	);
}
