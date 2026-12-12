import { createFileRoute } from "@tanstack/react-router";
import { useOrg } from "../org/context";
import { requireFeature } from "../org/guards";
import { IntegrationsView } from "../views/IntegrationsView";

export const Route = createFileRoute("/o/$slug/integrations")({
  beforeLoad: requireFeature("projects", true),
  component: function Page() {
    return <IntegrationsView {...useOrg().viewProps} />;
  },
});
