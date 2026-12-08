import { createFileRoute } from "@tanstack/react-router";
import { SettingsView } from "../views/SettingsView";

export const Route = createFileRoute("/o/$slug/settings")({
	component: SettingsView,
});
