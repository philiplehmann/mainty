import { createFileRoute } from "@tanstack/react-router";
import { useOrg } from "../org/context";
import { requireAdmin } from "../org/guards";
import { IntegrationsView } from "../views/IntegrationsView";

export const Route = createFileRoute("/o/$slug/integrations")({
  beforeLoad: requireAdmin,
  component: function Page() {
    return <IntegrationsView {...useOrg().viewProps} />;
  },
});
