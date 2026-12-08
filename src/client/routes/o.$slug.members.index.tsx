import { createFileRoute } from "@tanstack/react-router";
import { searchBoolean } from "../lib/search";
import { MembersView } from "../views/MembersView";

export const Route = createFileRoute("/o/$slug/members/")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { inactive?: boolean } => ({
    /** Inactive members are shown unless this is false. */
    inactive: searchBoolean(search.inactive),
  }),
  component: MembersView,
});
