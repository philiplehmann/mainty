import type { QueryClient } from "@tanstack/react-query";
import { QueryClientProvider } from "@tanstack/react-query";
import {
	createRootRouteWithContext,
	HeadContent,
	Link,
	Outlet,
	Scripts,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import appCss from "../tailwind.css?url";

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
			links: [{ rel: "stylesheet", href: appCss }],
		}),
		component: RootComponent,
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

function RootComponent() {
	return (
		<RootDocument>
			<QueryClientProvider client={Route.useRouteContext().queryClient}>
				<Outlet />
			</QueryClientProvider>
		</RootDocument>
	);
}

function RootDocument({ children }: { children: ReactNode }) {
	return (
		<html lang="en">
			<head>
				<HeadContent />
			</head>
			<body className="m-0 min-h-screen bg-stone-50">
				{children}
				<Scripts />
			</body>
		</html>
	);
}
