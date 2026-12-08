import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useOrg } from "../org/context";
import { AuditView } from "../views/AuditView";

export const Route = createFileRoute("/o/$slug/audit")({
	component: function Page() {
		const { org, viewer, viewProps } = useOrg();
		if (!viewer.isAdmin)
			return <Navigate to="/o/$slug" params={{ slug: org }} replace />;
		return <AuditView {...viewProps} />;
	},
});
