import { createFileRoute, redirect } from "@tanstack/react-router";
import { absenceStatusFilters } from "../components/absences";
import { searchBoolean, searchEnum, searchString } from "../lib/search";
import { requireFeature } from "../org/guards";
import { AbsencesView } from "../views/AbsencesView";

export const Route = createFileRoute("/o/$slug/absences")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    status?: (typeof absenceStatusFilters)[number];
    member?: string;
    past?: boolean;
  } => ({
    /** Defaults to the requests that wait for a decision. */
    status: searchEnum(absenceStatusFilters, search.status),
    member: searchString(search.member),
    past: searchBoolean(search.past),
  }),
  /** Team members see their own absences instead. */
  beforeLoad: (args) => {
    requireFeature("absences")(args);
    const { context, params } = args;
    if (!context.viewer.isAdmin)
      throw redirect({
        to: "/o/$slug/members/$memberId/absences",
        params: { slug: params.slug, memberId: context.viewer.teamMemberId },
        replace: true,
      });
  },
  component: AbsencesView,
});
