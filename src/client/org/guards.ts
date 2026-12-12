import { redirect } from "@tanstack/react-router";
import type { Feature } from "../../shared/features";
import type { Viewer } from "../../shared/types";

interface GuardArgs {
  context: { viewer: Viewer };
  params: { slug: string };
}

/** Where to go when a page isn't available: the first page the viewer has. */
function home({ context, params }: GuardArgs) {
  const { viewer } = context;
  const slug = params.slug;
  if (viewer.features.includes("planning"))
    return redirect({ to: "/o/$slug", params: { slug }, replace: true });
  if (viewer.features.includes("time"))
    return redirect({ to: "/o/$slug/time", params: { slug }, replace: true });
  if (viewer.features.includes("expenses"))
    return redirect({
      to: "/o/$slug/expenses",
      params: { slug },
      replace: true,
    });
  return redirect({
    to: "/o/$slug/members/$memberId",
    params: { slug, memberId: viewer.teamMemberId },
    replace: true,
  });
}

/** `beforeLoad` for administrator pages: others go to the plan. */
export function requireAdmin(args: GuardArgs) {
  if (!args.context.viewer.isAdmin) throw home(args);
}

/** `beforeLoad` for pages of a feature the viewer may not have. */
export function requireFeature(feature: Feature, admin = false) {
  return (args: GuardArgs) => {
    const { viewer } = args.context;
    if (!viewer.features.includes(feature) || (admin && !viewer.isAdmin))
      throw home(args);
  };
}
