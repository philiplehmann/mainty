import { createFileRoute } from "@tanstack/react-router";
import { searchString } from "../lib/search";
import { useOrg } from "../org/context";
import { requireAdmin } from "../org/guards";
import { AuditView } from "../views/AuditView";

export const Route = createFileRoute("/o/$slug/audit")({
	validateSearch: (search: Record<string, unknown>): { entity?: string } => ({
		entity: searchString(search.entity),
	}),
	beforeLoad: requireAdmin,
	component: function Page() {
		return <AuditView {...useOrg().viewProps} />;
	},
});
