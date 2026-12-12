import { createFileRoute } from "@tanstack/react-router";
import { requireFeature } from "../org/guards";
import { TasksView } from "../views/TasksView";

export const Route = createFileRoute("/o/$slug/tasks")({
  beforeLoad: requireFeature("planning"),
  component: TasksView,
});
