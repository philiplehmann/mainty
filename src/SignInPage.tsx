import { useState } from "react";

export function SignInPage({ error }: { error?: string }) {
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
