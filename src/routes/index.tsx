import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useState } from "react";
import { createOrganization } from "../lib/api";
import { sessionQuery } from "../lib/session";
import { SignInPage } from "../SignInPage";
import type { OrgRole } from "../types";

const roleLabels: Record<OrgRole, string> = {
	owner: "Owner",
	admin: "Administrator",
	member: "Team member",
};

export const Route = createFileRoute("/")({
	ssr: false,
	/** `choose` shows the picker even when the user belongs to one organization. */
	validateSearch: (search: Record<string, unknown>): { choose?: boolean } =>
		search.choose === true || search.choose === "true" ? { choose: true } : {},
	component: IndexPage,
});

function IndexPage() {
	const { choose } = Route.useSearch();
	const { data: session, isPending, error } = useQuery(sessionQuery);
	if (isPending)
		return <div className="p-8 text-sm text-stone-500">Loading…</div>;
	if (error)
		return (
			<div className="p-8 text-sm text-red-700">
				{error instanceof Error
					? error.message
					: "Unable to load your session."}
			</div>
		);
	if (!session?.user) return <SignInPage />;
	const [only] = session.organizations;
	if (!choose && only && session.organizations.length === 1)
		return <Navigate to="/o/$slug" params={{ slug: only.slug }} replace />;
	return (
		<OrganizationPicker
			email={session.user.email}
			organizations={session.organizations}
		/>
	);
}

function OrganizationPicker({
	email,
	organizations,
}: {
	email: string;
	organizations: { id: string; name: string; slug: string; role: OrgRole }[];
}) {
	const queryClient = useQueryClient();
	const navigate = Route.useNavigate();
	const [name, setName] = useState("");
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
	return (
		<main className="grid min-h-screen place-items-center bg-stone-50 p-6">
			<section className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-7 shadow-sm">
				<p className="text-xs font-bold uppercase tracking-widest text-emerald-700">
					Maintenance planner
				</p>
				<h1 className="mt-2 text-xl font-bold text-slate-800">
					Choose an organization
				</h1>
				{organizations.length ? (
					<ul className="mt-5 grid gap-2 p-0">
						{organizations.map((organization) => (
							<li key={organization.id} className="list-none">
								<Link
									to="/o/$slug"
									params={{ slug: organization.slug }}
									className="flex items-center justify-between rounded-lg border border-stone-200 px-4 py-3 text-sm font-semibold text-slate-700 hover:border-emerald-200 hover:bg-emerald-50/40"
								>
									<span className="truncate">{organization.name}</span>
									<span className="ml-3 whitespace-nowrap text-[11px] font-medium text-stone-500">
										{roleLabels[organization.role]}
									</span>
								</Link>
							</li>
						))}
					</ul>
				) : (
					<p className="mt-3 text-sm leading-6 text-stone-500">
						You don’t belong to an organization yet. Create one below, or ask an
						administrator to add <strong>{email}</strong> to theirs.
					</p>
				)}
				<form
					className="mt-6 grid gap-2 border-t border-stone-100 pt-5"
					onSubmit={(event) => {
						event.preventDefault();
						const trimmed = name.trim();
						if (trimmed) create.mutate(trimmed);
					}}
				>
					<label
						htmlFor="organization-name"
						className="text-xs font-semibold text-stone-600"
					>
						New organization
					</label>
					<div className="flex gap-2">
						<input
							id="organization-name"
							required
							maxLength={100}
							value={name}
							onChange={(event) => setName(event.currentTarget.value)}
							placeholder="e.g. Facilities Zurich"
							className="h-10 min-w-0 flex-1 rounded-lg border border-stone-200 px-3 text-sm"
						/>
						<button
							type="submit"
							disabled={create.isPending}
							className="rounded-lg bg-emerald-800 px-4 text-sm font-semibold text-white disabled:opacity-60"
						>
							Create
						</button>
					</div>
					{create.error && (
						<p className="m-0 text-sm text-red-700">
							{create.error instanceof Error
								? create.error.message
								: "The organization could not be created."}
						</p>
					)}
					<p className="m-0 text-[11px] leading-5 text-stone-400">
						You become its owner and can invite others by adding their email to
						the team.
					</p>
				</form>
				<button
					type="button"
					onClick={async () => {
						await fetch("/api/auth/sign-out", {
							method: "POST",
							credentials: "include",
						});
						window.location.assign("/");
					}}
					className="mt-5 text-xs font-semibold text-stone-500"
				>
					Sign out
				</button>
			</section>
		</main>
	);
}
