import { createFileRoute } from "@tanstack/react-router";
import { MembersView } from "../views/MembersView";

export const Route = createFileRoute("/o/$slug/members/")({
	component: MembersView,
});
