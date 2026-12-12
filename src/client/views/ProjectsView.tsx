import { getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import type { Project, SyncResult } from "../../shared/types";
import {
  Button,
  EmptyState,
  FilterTabs,
  Hint,
  PageHeader,
  Stack,
  Toolbar,
} from "../components/ui";
import {
  deleteProject,
  deleteProjectTask,
  importTrackerIssues,
  saveProject,
  saveProjectTask,
  syncProject,
} from "../lib/api";
import { keys } from "../lib/queries";
import { useAction } from "../lib/use-action";
import { useProjects } from "../lib/use-projects";
import { ImportDialog } from "./projects/ImportDialog";
import { ProjectCard } from "./projects/ProjectCard";
import { ProjectEditor } from "./projects/ProjectEditor";
import { TaskEditor } from "./projects/TaskEditor";
import { errorMessage, type ViewProps } from "./shared";

function syncMessage(result: SyncResult): string {
  const parts = [
    `${result.created} imported`,
    `${result.updated} updated`,
    ...(result.worklogs || result.failed
      ? [`${result.worklogs} worklogs logged`]
      : []),
    ...(result.failed ? [`${result.failed} worklogs failed`] : []),
  ];
  return `Synced: ${parts.join(", ")}.`;
}

const route = getRouteApi("/o/$slug/projects");

/** Projects and their tasks, which time entries are booked to. */
export function ProjectsView({ org, viewer, notify }: ViewProps) {
  const query = useProjects(org);
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const showArchived = search.show === "archived";
  const [projectDialog, setProjectDialog] = useState<{ id?: string } | null>(
    null,
  );
  const [taskDialog, setTaskDialog] = useState<{
    projectId: string;
    taskId?: string;
  } | null>(null);

  const catalog = query.data;
  const all = catalog?.projects ?? [];
  const shown = all.filter((project) => project.archived === showArchived);

  const [importFor, setImportFor] = useState<string | null>(null);

  const { busy, act } = useAction(notify, [keys.projects(org)]);

  const editingProject = all.find(
    (project) => project.id === projectDialog?.id,
  );
  const taskProject = all.find(
    (project) => project.id === taskDialog?.projectId,
  );
  const editingTask = catalog?.tasks.find(
    (task) => task.id === taskDialog?.taskId,
  );

  return (
    <>
      <PageHeader
        eyebrow="Records · Projects"
        title="Projects"
        subtitle={
          viewer.isAdmin
            ? "Group tracked time by project and task, and link tasks to GitHub or Jira issues. Hours are everyone's time."
            : "Book your time to these projects and tasks. Hours are your own time."
        }
        actions={
          viewer.isAdmin && (
            <Button
              variant="primary"
              icon="plus"
              data-testid="project-new"
              onClick={() => setProjectDialog({})}
            >
              New project
            </Button>
          )
        }
      />
      <Toolbar>
        <FilterTabs
          label="Projects to show"
          testId="projects-show"
          value={showArchived ? "archived" : "active"}
          options={[
            {
              value: "active",
              label: "Active",
              count: all.filter((project) => !project.archived).length,
            },
            {
              value: "archived",
              label: "Archived",
              count: all.filter((project) => project.archived).length,
            },
          ]}
          onChange={(value) =>
            void navigate({
              search: { show: value === "archived" ? "archived" : undefined },
              replace: true,
            })
          }
        />
      </Toolbar>
      {query.isLoading || !catalog ? (
        <EmptyState>
          {query.isError ? errorMessage(query.error) : "Loading projects…"}
        </EmptyState>
      ) : shown.length ? (
        <Stack>
          {shown.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              catalog={catalog}
              isAdmin={viewer.isAdmin}
              onEdit={() => setProjectDialog({ id: project.id })}
              onDelete={() => {
                if (!window.confirm(`Delete the project “${project.name}”?`))
                  return;
                void act(
                  () => deleteProject(org, project.id),
                  "Project deleted.",
                );
              }}
              onAddTask={() => setTaskDialog({ projectId: project.id })}
              onImport={() => setImportFor(project.id)}
              onSync={() =>
                void act(() => syncProject(org, project.id), syncMessage)
              }
              onEditTask={(task) =>
                setTaskDialog({ projectId: project.id, taskId: task.id })
              }
              onDeleteTask={(task) => {
                if (!window.confirm(`Remove the task “${task.name}”?`)) return;
                void act(
                  () => deleteProjectTask(org, project.id, task.id),
                  "Task removed.",
                );
              }}
            />
          ))}
        </Stack>
      ) : (
        <EmptyState>
          {showArchived
            ? "No archived projects."
            : viewer.isAdmin
              ? "No projects yet. Create one so people can book their time to it."
              : "No projects yet. An administrator can create them."}
        </EmptyState>
      )}
      {viewer.isAdmin && (
        <Hint className="mt-4">
          Connect GitHub and Jira under Administration → Integrations to import
          issues, sync their status and log time in Jira.
        </Hint>
      )}
      {importFor && (
        <ImportDialog
          org={org}
          project={all.find((project) => project.id === importFor) as Project}
          saving={busy}
          onCancel={() => setImportFor(null)}
          onImport={(issues, onError) =>
            void act(
              () => importTrackerIssues(org, importFor, issues),
              ({ tasks }) =>
                `Imported ${tasks.length} issue${tasks.length === 1 ? "" : "s"}.`,
              onError,
            ).then((saved) => saved && setImportFor(null))
          }
        />
      )}
      {projectDialog && (
        <ProjectEditor
          key={projectDialog.id ?? "new"}
          project={editingProject}
          saving={busy}
          onCancel={() => setProjectDialog(null)}
          onSave={(project, onError) =>
            void act(
              () => saveProject(org, project, !editingProject),
              editingProject ? "Project updated." : "Project created.",
              onError,
            ).then((saved) => saved && setProjectDialog(null))
          }
        />
      )}
      {taskDialog && taskProject && (
        <TaskEditor
          key={taskDialog.taskId ?? "new"}
          org={org}
          project={taskProject}
          task={editingTask}
          saving={busy}
          onCancel={() => setTaskDialog(null)}
          onSave={(task, onError) =>
            void act(
              () => saveProjectTask(org, taskProject.id, task, !editingTask),
              editingTask ? "Task updated." : "Task added.",
              onError,
            ).then((saved) => saved && setTaskDialog(null))
          }
        />
      )}
    </>
  );
}
