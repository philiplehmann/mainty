import { createFileRoute } from "@tanstack/react-router";
import { searchEnum } from "../lib/search";
import { useOrg } from "../org/context";
import { requireFeature } from "../org/guards";
import { ProjectsView } from "../views/ProjectsView";

export const Route = createFileRoute("/o/$slug/projects")({
  validateSearch: (search: Record<string, unknown>): { show?: "archived" } => ({
    /** Archived projects instead of active ones. */
    show: searchEnum(["archived"] as const, search.show),
  }),
  beforeLoad: requireFeature("projects"),
  component: function Page() {
    return <ProjectsView {...useOrg().viewProps} />;
  },
});
