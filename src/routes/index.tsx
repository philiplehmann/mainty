import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { App } from "../App";
import { fetchMaintenanceState, fetchSession } from "../lib/api";
import { getMondayISO } from "../scheduler";

const maintenanceStateQuery = {
	queryKey: ["maintenance-state"] as const,
	queryFn: fetchMaintenanceState,
	refetchInterval: 30_000,
};

export const Route = createFileRoute("/")({
	ssr: false,
	component: IndexPage,
});

function IndexPage() {
	const queryClient = useQueryClient();
	const {
		data: initialState,
		isPending,
		error,
	} = useQuery(maintenanceStateQuery);
	const { data: session, isPending: sessionPending } = useQuery({
		queryKey: ["session"],
		queryFn: () =>
			fetchSession().catch((cause: unknown) => ({
				user: null,
				viewer: null,
				error:
					cause instanceof Error
						? cause.message
						: "Sign in to access the planner.",
			})),
	});
	const initialToday = new Date().toISOString().slice(0, 10);
	if (isPending || sessionPending)
		return (
			<div className="p-8 text-sm text-stone-500">
				Loading maintenance plan…
			</div>
		);
	if (!session?.viewer) {
		if (initialState)
			queryClient.removeQueries({ queryKey: ["maintenance-state"] });
		return <SignInPage error={session?.error} />;
	}
	if (error || !initialState) {
		return (
			<div className="p-8 text-sm text-red-700">
				{error instanceof Error
					? error.message
					: "Unable to load the maintenance plan."}
			</div>
		);
	}
	return (
		<App
			initialState={initialState}
			initialWeek={getMondayISO(initialToday)}
			initialToday={initialToday}
			viewer={session.viewer}
		/>
	);
}

function SignInPage({ error }: { error?: string }) {
	const [signInError, setSignInError] = useState<string | undefined>(undefined);
	return (
		<main className="grid min-h-screen place-items-center p-6">
			<section className="w-full max-w-sm rounded-2xl border border-stone-200 bg-white p-7 shadow-sm">
				<p className="text-xs font-bold uppercase tracking-widest text-emerald-700">
					Maintenance planner
				</p>
				<h1 className="mt-2 text-xl font-bold text-slate-800">
					Sign in to continue
				</h1>
				{(signInError ?? error) && (
					<p className="mt-3 text-sm text-red-700">{signInError ?? error}</p>
				)}
				<button
					type="button"
					onClick={async () => {
						setSignInError(undefined);
						try {
							const configResponse = await fetch("/api/config");
							const config = (await configResponse.json()) as {
								oidcConfigured: boolean;
								oidcDomain: string | null;
							};
							if (!config.oidcConfigured || !config.oidcDomain)
								throw new Error("OIDC sign-in is not configured yet.");
							const result = (await fetch("/api/auth/sign-in/sso", {
								method: "POST",
								headers: { "Content-Type": "application/json" },
								body: JSON.stringify({
									domain: config.oidcDomain,
									callbackURL: "/",
									requestSignUp: true,
								}),
							}).then((response) => response.json())) as {
								url?: string;
								message?: string;
							};
							if (result.url) window.location.assign(result.url);
							else
								throw new Error(
									result.message ?? "OIDC sign-in could not be started.",
								);
						} catch (cause) {
							setSignInError(
								cause instanceof Error
									? cause.message
									: "Could not start sign-in.",
							);
						}
					}}
					className="mt-6 w-full rounded-lg bg-emerald-800 px-4 py-3 text-sm font-semibold text-white"
				>
					Continue with organization SSO
				</button>
			</section>
		</main>
	);
}
