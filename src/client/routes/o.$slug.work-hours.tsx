import { createFileRoute } from "@tanstack/react-router";
import { workRuleSets } from "../../shared/work-hours";
import { searchDate, searchEnum, searchString } from "../lib/search";
import { useOrg } from "../org/context";
import { requireFeature } from "../org/guards";
import { WorkHoursView } from "../views/WorkHoursView";

export const Route = createFileRoute("/o/$slug/work-hours")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    from?: string;
    to?: string;
    member?: string;
    rules?: (typeof workRuleSets)[number];
  } => ({
    /** YYYY-MM-DD; the period defaults to this month. */
    from: searchDate(search.from),
    to: searchDate(search.to),
    /** Whose hours to show; "all" is everyone (administrators). Defaults to the viewer. */
    member: searchString(search.member),
    /** The working-time law to check against; defaults to Switzerland. */
    rules: searchEnum(workRuleSets, search.rules),
  }),
  beforeLoad: requireFeature("time"),
  component: function Page() {
    return <WorkHoursView {...useOrg().viewProps} />;
  },
});
