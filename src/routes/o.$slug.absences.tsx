import { createFileRoute } from "@tanstack/react-router";
import { AbsencesView } from "../views/AbsencesView";

export const Route = createFileRoute("/o/$slug/absences")({
	component: AbsencesView,
});
