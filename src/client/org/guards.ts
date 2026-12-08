import { redirect } from "@tanstack/react-router";
import type { Viewer } from "../../shared/types";

interface GuardArgs {
  context: { viewer: Viewer };
  params: { slug: string };
}

/** `beforeLoad` for administrator pages: others go to the plan. */
export function requireAdmin({ context, params }: GuardArgs) {
  if (!context.viewer.isAdmin)
    throw redirect({
      to: "/o/$slug",
      params: { slug: params.slug },
      replace: true,
    });
}
