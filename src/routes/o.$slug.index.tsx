import { createFileRoute } from "@tanstack/react-router";
import { PlanView } from "../views/PlanView";

export const Route = createFileRoute("/o/$slug/")({
	component: PlanView,
});
