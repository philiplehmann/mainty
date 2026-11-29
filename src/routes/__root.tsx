import type { QueryClient } from "@tanstack/react-query";
import { QueryClientProvider } from "@tanstack/react-query";
import {
	createRootRouteWithContext,
	HeadContent,
	Link,
	Outlet,
} from "@tanstack/react-router";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()(
	{
		head: () => ({
			meta: [
				{ charSet: "utf-8" },
				{ name: "viewport", content: "width=device-width, initial-scale=1" },
				{ name: "theme-color", content: "#f5f6f2" },
				{
					name: "description",
					content: "A calm, predictable plan for recurring team maintenance.",
				},
				{ title: "Maintenance planner" },
			],
		}),
		component: () => (
			<>
				<HeadContent />
				<QueryClientProvider client={Route.useRouteContext().queryClient}>
					<Outlet />
				</QueryClientProvider>
			</>
		),
		notFoundComponent: () => (
			<main className="grid min-h-screen place-items-center p-6 text-center">
				<div>
					<h1 className="text-xl font-bold text-slate-800">Page not found</h1>
					<p className="mt-2 text-sm text-stone-500">
						That page isn’t part of the maintenance planner.
					</p>
					<Link
						to="/"
						className="mt-4 inline-block text-sm font-semibold text-emerald-800"
					>
						Return to the planner
					</Link>
				</div>
			</main>
		),
	},
);
