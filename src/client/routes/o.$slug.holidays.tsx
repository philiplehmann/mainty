import { createFileRoute } from "@tanstack/react-router";
import { requireAdmin } from "../org/guards";
import { HolidaysView } from "../views/HolidaysView";

export const Route = createFileRoute("/o/$slug/holidays")({
  beforeLoad: requireAdmin,
  component: HolidaysView,
});
