import type { QueryClient } from "@tanstack/react-query";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
} from "@tanstack/react-router";
import { CenteredCard, Hint, TextLink } from "../components/ui";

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
      <CenteredCard title="Page not found">
        <Hint>That page isn’t part of the maintenance planner.</Hint>
        <TextLink to="/">Return to the planner</TextLink>
      </CenteredCard>
    ),
  },
);
