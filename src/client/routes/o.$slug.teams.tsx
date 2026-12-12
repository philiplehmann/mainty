import { createFileRoute } from "@tanstack/react-router";
import { requireFeature } from "../org/guards";
import { TeamsView } from "../views/TeamsView";

export const Route = createFileRoute("/o/$slug/teams")({
  beforeLoad: requireFeature("teams"),
  component: TeamsView,
});
