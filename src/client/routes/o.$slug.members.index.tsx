import { createFileRoute } from "@tanstack/react-router";
import { searchBoolean, searchString } from "../lib/search";
import { MembersView } from "../views/MembersView";

export const Route = createFileRoute("/o/$slug/members/")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { inactive?: boolean; q?: string } => ({
    /** Inactive members are shown unless this is false. */
    inactive: searchBoolean(search.inactive),
    /** Only members whose name or email contains this. */
    q: searchString(search.q),
  }),
  component: MembersView,
});
