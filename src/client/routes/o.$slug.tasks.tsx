import { createFileRoute } from "@tanstack/react-router";
import { TasksView } from "../views/TasksView";

export const Route = createFileRoute("/o/$slug/tasks")({
  component: TasksView,
});
