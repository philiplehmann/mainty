import { createFileRoute } from "@tanstack/react-router";
import { requireAdmin } from "../org/guards";
import { SettingsView } from "../views/SettingsView";

export const Route = createFileRoute("/o/$slug/settings")({
  beforeLoad: requireAdmin,
  component: SettingsView,
});
