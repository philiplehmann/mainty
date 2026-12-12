import { createFileRoute } from "@tanstack/react-router";
import { searchMonth, searchString } from "../lib/search";
import { useOrg } from "../org/context";
import { requireFeature } from "../org/guards";
import { TimeView } from "../views/TimeView";

export const Route = createFileRoute("/o/$slug/time")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { month?: string; member?: string } => ({
    /** YYYY-MM; defaults to this month. */
    month: searchMonth(search.month),
    /** Whose time to show; defaults to the viewer. */
    member: searchString(search.member),
  }),
  beforeLoad: requireFeature("time"),
  component: function Page() {
    return <TimeView {...useOrg().viewProps} />;
  },
});
