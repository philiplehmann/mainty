import { createFileRoute } from "@tanstack/react-router";
import { searchDate, searchString } from "../lib/search";
import { useOrg } from "../org/context";
import { requireAdmin } from "../org/guards";
import { AuditView } from "../views/AuditView";

export const Route = createFileRoute("/o/$slug/audit")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    entity?: string;
    from?: string;
    to?: string;
    actor?: string;
    entityId?: string;
  } => ({
    entity: searchString(search.entity),
    from: searchDate(search.from),
    to: searchDate(search.to),
    actor: searchString(search.actor),
    entityId: searchString(search.entityId),
  }),
  beforeLoad: requireAdmin,
  component: function Page() {
    return <AuditView {...useOrg().viewProps} />;
  },
});
