import { createFileRoute } from "@tanstack/react-router";
import { useOrg } from "../org/context";
import { TimeView } from "../views/TimeView";

export const Route = createFileRoute("/o/$slug/time")({
	component: function Page() {
		return <TimeView {...useOrg().viewProps} />;
	},
});
