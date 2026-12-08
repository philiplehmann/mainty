import { createFileRoute } from "@tanstack/react-router";
import { TeamsView } from "../views/TeamsView";

export const Route = createFileRoute("/o/$slug/teams")({
  component: TeamsView,
});
