import { createFileRoute } from "@tanstack/react-router";
import { searchDate, searchString } from "../lib/search";
import { requireFeature } from "../org/guards";
import { PlanView } from "../views/PlanView";

export const Route = createFileRoute("/o/$slug/")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { week?: string; member?: string } => ({
    /** Any day of the week to show; defaults to this week. */
    week: searchDate(search.week),
    /** Whose tasks to show: a member id or "all"; defaults to the viewer. */
    member: searchString(search.member),
  }),
  beforeLoad: requireFeature("planning"),
  component: PlanView,
});
