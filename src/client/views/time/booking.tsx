import { providerLabels } from "../../../shared/issues";
import type { ProjectCatalog, TimeEntry } from "../../../shared/types";
import { Badge, ExternalLink, Field, Select } from "../../components/ui";

export type Booking = Pick<TimeEntry, "projectId" | "taskId">;

export const noBooking: Booking = { projectId: null, taskId: null };

/** The project and task of an entry, with its issue link. */
export function bookingOf(catalog: ProjectCatalog | undefined, entry: Booking) {
  const project = catalog?.projects.find((item) => item.id === entry.projectId);
  const task = catalog?.tasks.find((item) => item.id === entry.taskId);
  return { project, task };
}

/**
 * Project and task pickers. Archived projects and done tasks are offered only
 * when `keep` (the entry being edited) already uses them.
 */
export function BookingSelects({
  catalog,
  value,
  keep = noBooking,
  labelled,
  onChange,
}: {
  catalog: ProjectCatalog;
  value: Booking;
  keep?: Booking;
  /** Show field labels (in forms) instead of placeholders (in the timer bar). */
  labelled: boolean;
  onChange: (value: Booking) => void;
}) {
  const projects = catalog.projects.filter(
    (project) => !project.archived || project.id === keep.projectId,
  );
  const tasks = catalog.tasks.filter(
    (task) =>
      task.projectId === value.projectId &&
      (!task.done || task.id === keep.taskId),
  );
  const projectSelect = (
    <Select
      size={labelled ? "md" : "sm"}
      aria-label={labelled ? undefined : "Project"}
      data-testid={labelled ? "time-entry-project" : "timer-project"}
      value={value.projectId ?? ""}
      onChange={(event) =>
        onChange({ projectId: event.currentTarget.value || null, taskId: null })
      }
    >
      <option value="">{labelled ? "No project" : "Project…"}</option>
      {projects.map((project) => (
        <option key={project.id} value={project.id}>
          {project.name}
          {project.client ? ` · ${project.client}` : ""}
        </option>
      ))}
    </Select>
  );
  const taskSelect = (
    <Select
      size={labelled ? "md" : "sm"}
      aria-label={labelled ? undefined : "Task"}
      data-testid={labelled ? "time-entry-task" : "timer-task"}
      disabled={!value.projectId || !tasks.length}
      value={value.taskId ?? ""}
      onChange={(event) =>
        onChange({ ...value, taskId: event.currentTarget.value || null })
      }
    >
      <option value="">{labelled ? "No task" : "Task…"}</option>
      {tasks.map((task) => (
        <option key={task.id} value={task.id}>
          {task.issue ? `${task.issue.key} · ` : ""}
          {task.name}
        </option>
      ))}
    </Select>
  );
  if (!labelled)
    return (
      <>
        <span className="min-w-[140px] flex-1 basis-36">{projectSelect}</span>
        <span className="min-w-[140px] flex-1 basis-36">{taskSelect}</span>
      </>
    );
  return (
    <>
      <Field label="Project">{projectSelect}</Field>
      <Field label="Task">{taskSelect}</Field>
    </>
  );
}

/** "Project · Task" with a link to the task's issue. */
export function BookingLine({
  catalog,
  entry,
}: {
  catalog: ProjectCatalog | undefined;
  entry: Booking;
}) {
  const { project, task } = bookingOf(catalog, entry);
  if (!project) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
      <Badge tone="blue">{project.name}</Badge>
      {task && <span className="text-slate-700">{task.name}</span>}
      {task?.issue && (
        <ExternalLink
          href={task.issue.url}
          label={`Open ${task.issue.key} in ${providerLabels[task.issue.provider]}`}
          testId="booking-issue"
        >
          {task.issue.key}
        </ExternalLink>
      )}
    </span>
  );
}
