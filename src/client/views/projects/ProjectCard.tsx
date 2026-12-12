import { providerLabels } from "../../../shared/issues";
import type {
  Project,
  ProjectCatalog,
  ProjectTask,
} from "../../../shared/types";
import {
  Badge,
  Card,
  CardHeader,
  ExternalLink,
  IconButton,
  Item,
  ItemList,
} from "../../components/ui";
import { hours, sourceLabel } from "./format";

export function ProjectCard({
  project,
  catalog,
  isAdmin,
  onEdit,
  onDelete,
  onAddTask,
  onEditTask,
  onDeleteTask,
  onImport,
  onSync,
}: {
  project: Project;
  catalog: ProjectCatalog;
  isAdmin: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onAddTask: () => void;
  onEditTask: (task: ProjectTask) => void;
  onDeleteTask: (task: ProjectTask) => void;
  onImport: () => void;
  onSync: () => void;
}) {
  const tracker =
    isAdmin && project.issueSource && !project.archived
      ? providerLabels[project.issueSource.provider]
      : null;
  const tasks = catalog.tasks.filter((task) => task.projectId === project.id);
  return (
    <Card
      as="article"
      aria-label={project.name}
      tone={project.archived ? "muted" : "default"}
      // Keyed by name: tests know the names of the projects they create.
      testId={`project-card-${project.name}`}
    >
      <CardHeader
        title={project.name}
        badges={
          <>
            {project.client && <Badge tone="blue">{project.client}</Badge>}
            {project.archived && <Badge>Archived</Badge>}
            {project.issueSource && (
              <Badge tone="violet">{sourceLabel(project.issueSource)}</Badge>
            )}
            {project.autoImport && <Badge tone="violet">Auto-import</Badge>}
            {project.logWork && <Badge tone="violet">Logs time in Jira</Badge>}
            <span className="text-xs font-normal text-stone-500">
              {hours(catalog.minutes[project.id])}
            </span>
          </>
        }
        actions={
          isAdmin && (
            <>
              {tracker && (
                <>
                  <IconButton
                    icon="link"
                    label={`Import issues from ${tracker}`}
                    onClick={onImport}
                    testId="project-import"
                  />
                  <IconButton
                    icon="repeat"
                    label={`Sync with ${tracker}`}
                    onClick={onSync}
                    testId="project-sync"
                  />
                </>
              )}
              <IconButton
                icon="plus"
                label="Add task"
                onClick={onAddTask}
                testId="project-add-task"
              />
              <IconButton
                icon="edit"
                label="Edit project"
                onClick={onEdit}
                testId="project-edit"
              />
              <IconButton
                icon="trash"
                label="Delete project"
                danger
                onClick={onDelete}
                testId="project-delete"
              />
            </>
          )
        }
      >
        {project.description && (
          <span className="whitespace-pre-line">{project.description}</span>
        )}
      </CardHeader>
      {tasks.length > 0 && (
        <div className="mt-3">
          <ItemList label={`Tasks of ${project.name}`} testId="project-tasks">
            {tasks.map((task) => (
              <Item
                key={task.id}
                // Keyed by name: tests know the names of the tasks they add.
                testId={`project-task-${task.name}`}
                icon={task.done ? "check" : "tasks"}
                meta={
                  <span className="flex flex-wrap items-center justify-end gap-2">
                    {task.issue && (
                      <ExternalLink
                        href={task.issue.url}
                        label={`Open ${task.issue.key} in ${providerLabels[task.issue.provider]}`}
                        testId="project-task-issue"
                      >
                        {task.issue.key}
                      </ExternalLink>
                    )}
                    {task.issueStatus && (
                      <Badge tone={task.done ? "green" : "neutral"}>
                        {task.issueStatus}
                      </Badge>
                    )}
                    {task.done && <Badge tone="green">Done</Badge>}
                    {hours(catalog.minutes[task.id])}
                    {isAdmin && (
                      <>
                        <IconButton
                          icon="edit"
                          label={`Edit task ${task.name}`}
                          onClick={() => onEditTask(task)}
                          testId="project-task-edit"
                        />
                        <IconButton
                          icon="trash"
                          label={`Remove task ${task.name}`}
                          danger
                          onClick={() => onDeleteTask(task)}
                          testId="project-task-remove"
                        />
                      </>
                    )}
                  </span>
                }
              >
                {task.name}
              </Item>
            ))}
          </ItemList>
        </div>
      )}
    </Card>
  );
}
