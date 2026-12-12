import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { parseIssueReference } from "../../shared/issues";
import { formatMinutes } from "../../shared/timesheet";
import type {
  IssueProvider,
  IssueSource,
  Project,
  ProjectCatalog,
  ProjectTask,
  SyncResult,
} from "../../shared/types";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  CheckboxList,
  EmptyState,
  ExternalLink,
  Field,
  FieldWithAction,
  FilterTabs,
  FormActions,
  FormError,
  FormGrid,
  Hint,
  IconButton,
  Input,
  Item,
  ItemList,
  Modal,
  Notice,
  PageHeader,
  Select,
  Stack,
  Textarea,
  Toolbar,
} from "../components/ui";
import {
  deleteProject,
  deleteProjectTask,
  fetchTrackerIssues,
  importTrackerIssues,
  lookupIssue,
  type ProjectTaskForm,
  saveProject,
  saveProjectTask,
  syncProject,
} from "../lib/api";
import { useProjects } from "../lib/use-projects";
import { idFor, providerLabels } from "../org/format";
import { errorMessage, type ViewProps } from "./shared";

function sourceLabel(source: IssueSource): string {
  return `${providerLabels[source.provider]} ${source.project}`;
}

function hours(minutes: number | undefined): string {
  return `${formatMinutes(minutes ?? 0)} h`;
}

function ProjectEditor({
  project,
  saving,
  onCancel,
  onSave,
}: {
  project?: Project;
  saving: boolean;
  onCancel: () => void;
  onSave: (project: Project, onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  const [provider, setProvider] = useState<IssueProvider | "">(
    project?.issueSource?.provider ?? "",
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    setError("");
    onSave(
      {
        id: project?.id ?? idFor("project"),
        name: text("name"),
        client: text("client"),
        description: text("description"),
        archived: data.get("archived") === "on",
        autoImport: provider !== "" && data.get("autoImport") === "on",
        logWork: provider === "jira" && data.get("logWork") === "on",
        issueSource: provider
          ? {
              provider,
              project: text("issueProject"),
              baseUrl: provider === "jira" ? text("issueBaseUrl") : null,
            }
          : null,
      },
      setError,
    );
  }
  return (
    <Modal
      title={project ? "Edit project" : "Create a project"}
      eyebrow="Projects"
      description="People book their time to a project and, optionally, one of its tasks."
      onClose={onCancel}
    >
      <form onSubmit={submit}>
        <FormGrid columns={2}>
          <Field label="Project name" wide>
            <Input
              name="name"
              required
              maxLength={100}
              defaultValue={project?.name ?? ""}
            />
          </Field>
          <Field label="Client (optional)" wide>
            <Input
              name="client"
              maxLength={100}
              defaultValue={project?.client ?? ""}
            />
          </Field>
          <Field label="Description (optional)" wide>
            <Textarea
              name="description"
              maxLength={1000}
              rows={2}
              defaultValue={project?.description ?? ""}
            />
          </Field>
          <Field
            label="Issue tracker"
            wide
            hint="Lets you link tasks by issue number or key instead of the full URL."
          >
            <Select
              value={provider}
              onChange={(event) =>
                setProvider(event.currentTarget.value as IssueProvider | "")
              }
            >
              <option value="">None</option>
              <option value="github">GitHub repository</option>
              <option value="jira">Jira project</option>
            </Select>
          </Field>
          {provider === "github" && (
            <Field label="Repository" wide>
              <Input
                name="issueProject"
                required
                placeholder="owner/repository"
                defaultValue={project?.issueSource?.project ?? ""}
              />
            </Field>
          )}
          {provider === "jira" && (
            <>
              <Field label="Jira site">
                <Input
                  name="issueBaseUrl"
                  type="url"
                  required
                  placeholder="https://your-site.atlassian.net"
                  defaultValue={project?.issueSource?.baseUrl ?? ""}
                />
              </Field>
              <Field label="Project key">
                <Input
                  name="issueProject"
                  required
                  placeholder="OPS"
                  defaultValue={project?.issueSource?.project ?? ""}
                />
              </Field>
            </>
          )}
          {provider && (
            <Checkbox
              name="autoImport"
              defaultChecked={project?.autoImport}
              label="Import new issues automatically"
              hint="Sync and webhooks add new open issues as tasks."
            />
          )}
          {provider === "jira" && (
            <Checkbox
              name="logWork"
              defaultChecked={project?.logWork}
              label="Log time in Jira"
              hint="Time booked to a task's issue becomes a worklog on it."
            />
          )}
          {project && (
            <Checkbox
              name="archived"
              defaultChecked={project.archived}
              label="Archived"
              hint="Archived projects keep their time but take no new entries."
            />
          )}
          {error && <FormError>{error}</FormError>}
          <FormActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={saving}>
              Save project
            </Button>
          </FormActions>
        </FormGrid>
      </form>
    </Modal>
  );
}

function TaskEditor({
  org,
  project,
  task,
  saving,
  onCancel,
  onSave,
}: {
  org: string;
  project: Project;
  task?: ProjectTask;
  saving: boolean;
  onCancel: () => void;
  onSave: (task: ProjectTaskForm, onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  const [name, setName] = useState(task?.name ?? "");
  const [issue, setIssue] = useState(task?.issue?.url ?? "");
  const [lookup, setLookup] = useState<{
    busy: boolean;
    message: string | null;
  }>({ busy: false, message: null });
  const parsed = parseIssueReference(issue, project.issueSource);

  async function fetchTitle() {
    setLookup({ busy: true, message: null });
    try {
      const result = await lookupIssue(org, { projectId: project.id, issue });
      if (result.details) {
        setName(result.details.title.slice(0, 200));
        setLookup({
          busy: false,
          message: `${result.issue.key} · ${result.details.status}`,
        });
      } else
        setLookup({
          busy: false,
          message: `${result.issue.key} found, but its tracker didn't share the title. Enter it yourself.`,
        });
    } catch (error) {
      setLookup({ busy: false, message: errorMessage(error) });
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError("");
    onSave(
      {
        id: task?.id ?? idFor("project-task"),
        name: name.trim(),
        done: data.get("done") === "on",
        issue: issue.trim(),
      },
      setError,
    );
  }
  return (
    <Modal
      title={task ? "Edit task" : "Add a task"}
      eyebrow={project.name}
      description="Link a GitHub or Jira issue to see the work behind the time."
      onClose={onCancel}
    >
      <form onSubmit={submit}>
        <FormGrid>
          <FieldWithAction
            label="Issue (optional)"
            hint={
              lookup.message ??
              (issue.trim()
                ? parsed
                  ? `Links to ${parsed.key}.`
                  : "Not a recognized issue yet."
                : project.issueSource
                  ? `A URL, or an issue of ${sourceLabel(project.issueSource)} by ${project.issueSource.provider === "github" ? "number" : "key"}.`
                  : "A GitHub or Jira issue URL, or owner/repo#number.")
            }
            action={
              <Button
                size="sm"
                disabled={!parsed || lookup.busy}
                onClick={() => void fetchTitle()}
              >
                Fetch title
              </Button>
            }
          >
            <Input
              value={issue}
              maxLength={500}
              onChange={(event) => {
                setIssue(event.currentTarget.value);
                setLookup({ busy: false, message: null });
              }}
            />
          </FieldWithAction>
          <Field label="Task name">
            <Input
              name="name"
              required
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </Field>
          {task && (
            <Checkbox
              name="done"
              defaultChecked={task.done}
              label="Done"
              hint="Done tasks keep their time but take no new entries."
            />
          )}
          {error && <FormError>{error}</FormError>}
          <FormActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={saving}>
              Save task
            </Button>
          </FormActions>
        </FormGrid>
      </form>
    </Modal>
  );
}

function ProjectCard({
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
                  />
                  <IconButton
                    icon="repeat"
                    label={`Sync with ${tracker}`}
                    onClick={onSync}
                  />
                </>
              )}
              <IconButton icon="plus" label="Add task" onClick={onAddTask} />
              <IconButton icon="edit" label="Edit project" onClick={onEdit} />
              <IconButton
                icon="trash"
                label="Delete project"
                danger
                onClick={onDelete}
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
          <ItemList label={`Tasks of ${project.name}`}>
            {tasks.map((task) => (
              <Item
                key={task.id}
                icon={task.done ? "check" : "tasks"}
                meta={
                  <span className="flex flex-wrap items-center justify-end gap-2">
                    {task.issue && (
                      <ExternalLink
                        href={task.issue.url}
                        label={`Open ${task.issue.key} in ${providerLabels[task.issue.provider]}`}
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
                        />
                        <IconButton
                          icon="trash"
                          label={`Remove task ${task.name}`}
                          danger
                          onClick={() => onDeleteTask(task)}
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

/** Lists the tracker's open issues to pick some as tasks. */
function ImportDialog({
  org,
  project,
  saving,
  onCancel,
  onImport,
}: {
  org: string;
  project: Project;
  saving: boolean;
  onCancel: () => void;
  onImport: (issues: string[], onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ["tracker-issues", org, project.id],
    queryFn: () => fetchTrackerIssues(org, project.id),
  });
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const needle = filter.trim().toLowerCase();
  const issues = (query.data?.issues ?? []).filter(
    (found) =>
      !needle ||
      found.title.toLowerCase().includes(needle) ||
      found.issue.key.toLowerCase().includes(needle),
  );
  const tracker = project.issueSource
    ? sourceLabel(project.issueSource)
    : "the tracker";
  return (
    <Modal
      title="Import issues"
      eyebrow={project.name}
      description={`Open issues in ${tracker}. Each becomes a task named after the issue.`}
      onClose={onCancel}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setError("");
          onImport([...selected], setError);
        }}
      >
        <FormGrid>
          <Field label="Filter">
            <Input
              value={filter}
              onChange={(event) => setFilter(event.currentTarget.value)}
              placeholder="Title or key"
            />
          </Field>
          {query.isLoading ? (
            <EmptyState>Loading issues…</EmptyState>
          ) : query.isError ? (
            <Notice tone="danger">{errorMessage(query.error)}</Notice>
          ) : issues.length ? (
            <CheckboxList>
              {issues.map((found) => (
                <Checkbox
                  key={found.issue.url}
                  checked={
                    Boolean(found.taskId) || selected.has(found.issue.url)
                  }
                  disabled={Boolean(found.taskId)}
                  onChange={(event) => {
                    const next = new Set(selected);
                    if (event.currentTarget.checked) next.add(found.issue.url);
                    else next.delete(found.issue.url);
                    setSelected(next);
                  }}
                  label={`${found.issue.key} · ${found.title}`}
                  hint={found.taskId ? "Already a task" : found.status}
                />
              ))}
            </CheckboxList>
          ) : (
            <EmptyState>No open issues found.</EmptyState>
          )}
          {error && <FormError>{error}</FormError>}
          <FormActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button
              variant="primary"
              type="submit"
              disabled={saving || !selected.size}
            >
              Import {selected.size || ""} issue{selected.size === 1 ? "" : "s"}
            </Button>
          </FormActions>
        </FormGrid>
      </form>
    </Modal>
  );
}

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
  const queryClient = useQueryClient();
  const query = useProjects(org);
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const showArchived = search.show === "archived";
  const [busy, setBusy] = useState(false);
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

  async function act<T>(
    action: () => Promise<T>,
    message: string | ((result: T) => string),
    onError?: (message: string) => void,
  ) {
    setBusy(true);
    try {
      const result = await action();
      notify(typeof message === "string" ? message : message(result));
      await queryClient.invalidateQueries({ queryKey: ["projects", org] });
      return true;
    } catch (error) {
      if (onError) onError(errorMessage(error));
      else notify(errorMessage(error), true);
      return false;
    } finally {
      setBusy(false);
    }
  }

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
