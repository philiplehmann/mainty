import { useStore } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import type { ProjectTaskInput } from "../../shared/api/projects";
import { parseIssueReference, providerLabels } from "../../shared/issues";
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
  FormGrid,
  Hint,
  IconButton,
  Input,
  Item,
  ItemList,
  Modal,
  Notice,
  PageHeader,
  Stack,
  Toolbar,
} from "../components/ui";
import {
  deleteProject,
  deleteProjectTask,
  fetchTrackerIssues,
  importTrackerIssues,
  lookupIssue,
  saveProject,
  saveProjectTask,
  syncProject,
} from "../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { keys } from "../lib/queries";
import { useAction } from "../lib/use-action";
import { useProjects } from "../lib/use-projects";
import { idFor } from "../org/format";
import { errorMessage, type ViewProps } from "./shared";

function sourceLabel(source: IssueSource): string {
  return `${providerLabels[source.provider]} ${source.project}`;
}

function hours(minutes: number | undefined): string {
  return `${formatMinutes(minutes ?? 0)} h`;
}

interface ProjectFormValues {
  name: string;
  client: string;
  description: string;
  provider: IssueProvider | "";
  issueProject: string;
  issueBaseUrl: string;
  autoImport: boolean;
  logWork: boolean;
  archived: boolean;
}

function projectFromForm(id: string, values: ProjectFormValues): Project {
  const { provider } = values;
  return {
    id,
    name: values.name.trim(),
    client: values.client.trim(),
    description: values.description.trim(),
    archived: values.archived,
    autoImport: provider !== "" && values.autoImport,
    logWork: provider === "jira" && values.logWork,
    issueSource: provider
      ? {
          provider,
          project: values.issueProject.trim(),
          baseUrl: provider === "jira" ? values.issueBaseUrl.trim() : null,
        }
      : null,
  };
}

function jiraSiteError({ provider, issueBaseUrl }: ProjectFormValues) {
  if (provider !== "jira") return undefined;
  if (!issueBaseUrl.trim()) return "The Jira site is required.";
  return URL.canParse(issueBaseUrl.trim())
    ? undefined
    : "Enter the site's address, like https://your-site.atlassian.net.";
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
  const [id] = useState(() => project?.id ?? idFor("project"));
  const form = useAppForm({
    defaultValues: {
      name: project?.name ?? "",
      client: project?.client ?? "",
      description: project?.description ?? "",
      provider: project?.issueSource?.provider ?? "",
      issueProject: project?.issueSource?.project ?? "",
      issueBaseUrl: project?.issueSource?.baseUrl ?? "",
      autoImport: project?.autoImport ?? false,
      logWork: project?.logWork ?? false,
      archived: project?.archived ?? false,
    } as ProjectFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.ProjectModel.project,
        (values: ProjectFormValues) => projectFromForm(id, values),
        {
          fields: {
            "issueSource/project": "issueProject",
            "issueSource/baseUrl": "issueBaseUrl",
          },
          check: (values) => ({ issueBaseUrl: jiraSiteError(values) }),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onSave(projectFromForm(id, value), setError);
    },
  });
  const provider = useStore(form.store, (state) => state.values.provider);
  return (
    <Modal
      title={project ? "Edit project" : "Create a project"}
      eyebrow="Projects"
      description="People book their time to a project and, optionally, one of its tasks."
      onClose={onCancel}
      testId="project-dialog"
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid columns={2}>
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                label="Project name"
                wide
                testId="project-form-name"
              />
            )}
          </form.AppField>
          <form.AppField name="client">
            {(field) => (
              <field.TextField
                label="Client (optional)"
                wide
                testId="project-form-client"
              />
            )}
          </form.AppField>
          <form.AppField name="description">
            {(field) => (
              <field.TextareaField
                label="Description (optional)"
                wide
                rows={2}
                testId="project-form-description"
              />
            )}
          </form.AppField>
          <form.AppField name="provider">
            {(field) => (
              <field.SelectField
                label="Issue tracker"
                wide
                testId="project-form-provider"
                hint="Lets you link tasks by issue number or key instead of the full URL."
              >
                <option value="">None</option>
                <option value="github">GitHub repository</option>
                <option value="jira">Jira project</option>
              </field.SelectField>
            )}
          </form.AppField>
          {provider === "github" && (
            <form.AppField name="issueProject">
              {(field) => (
                <field.TextField
                  label="Repository"
                  wide
                  placeholder="owner/repository"
                  testId="project-form-issue-project"
                />
              )}
            </form.AppField>
          )}
          {provider === "jira" && (
            <>
              <form.AppField name="issueBaseUrl">
                {(field) => (
                  <field.TextField
                    label="Jira site"
                    type="url"
                    placeholder="https://your-site.atlassian.net"
                    testId="project-form-issue-base-url"
                  />
                )}
              </form.AppField>
              <form.AppField name="issueProject">
                {(field) => (
                  <field.TextField
                    label="Project key"
                    placeholder="OPS"
                    testId="project-form-issue-project"
                  />
                )}
              </form.AppField>
            </>
          )}
          {provider && (
            <form.AppField name="autoImport">
              {(field) => (
                <field.CheckboxField
                  label="Import new issues automatically"
                  data-testid="project-form-auto-import"
                  hint="Sync and webhooks add new open issues as tasks."
                />
              )}
            </form.AppField>
          )}
          {provider === "jira" && (
            <form.AppField name="logWork">
              {(field) => (
                <field.CheckboxField
                  label="Log time in Jira"
                  data-testid="project-form-log-work"
                  hint="Time booked to a task's issue becomes a worklog on it."
                />
              )}
            </form.AppField>
          )}
          {project && (
            <form.AppField name="archived">
              {(field) => (
                <field.CheckboxField
                  label="Archived"
                  data-testid="project-form-archived"
                  hint="Archived projects keep their time but take no new entries."
                />
              )}
            </form.AppField>
          )}
          <form.AppForm>
            <form.FormErrors error={error} testId="project-form-error" />
            <FormActions>
              <Button onClick={onCancel} data-testid="project-form-cancel">
                Cancel
              </Button>
              <form.SubmitButton disabled={saving} testId="project-form-save">
                Save project
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}

interface TaskFormValues {
  issue: string;
  name: string;
  done: boolean;
}

function taskFromForm(id: string, values: TaskFormValues): ProjectTaskInput {
  return {
    id,
    name: values.name.trim(),
    done: values.done,
    issue: values.issue.trim(),
  };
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
  onSave: (task: ProjectTaskInput, onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  const [id] = useState(() => task?.id ?? idFor("project-task"));
  const form = useAppForm({
    defaultValues: {
      issue: task?.issue?.url ?? "",
      name: task?.name ?? "",
      done: task?.done ?? false,
    } as TaskFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.ProjectModel.task,
        (values: TaskFormValues) => taskFromForm(id, values),
        { fields: { issue: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onSave(taskFromForm(id, value), setError);
    },
  });
  const issue = useStore(form.store, (state) => state.values.issue);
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
        form.setFieldValue("name", result.details.title.slice(0, 200));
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

  return (
    <Modal
      title={task ? "Edit task" : "Add a task"}
      eyebrow={project.name}
      description="Link a GitHub or Jira issue to see the work behind the time."
      onClose={onCancel}
      testId="task-dialog"
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid>
          <form.Field name="issue">
            {(field) => (
              <FieldWithAction
                label="Issue (optional)"
                testId="task-form-issue"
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
                    data-testid="task-form-fetch-title"
                    disabled={!parsed || lookup.busy}
                    onClick={() => void fetchTitle()}
                  >
                    Fetch title
                  </Button>
                }
              >
                <Input
                  data-testid="task-form-issue-input"
                  value={field.state.value}
                  onChange={(event) => {
                    field.handleChange(event.currentTarget.value);
                    setLookup({ busy: false, message: null });
                  }}
                  onBlur={field.handleBlur}
                />
              </FieldWithAction>
            )}
          </form.Field>
          <form.AppField name="name">
            {(field) => (
              <field.TextField label="Task name" testId="task-form-name" />
            )}
          </form.AppField>
          {task && (
            <form.AppField name="done">
              {(field) => (
                <field.CheckboxField
                  label="Done"
                  hint="Done tasks keep their time but take no new entries."
                />
              )}
            </form.AppField>
          )}
          <form.AppForm>
            <form.FormErrors error={error} testId="task-form-error" />
            <FormActions>
              <Button onClick={onCancel} data-testid="task-form-cancel">
                Cancel
              </Button>
              <form.SubmitButton disabled={saving} testId="task-form-save">
                Save task
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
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

interface ImportFormValues {
  issues: string[];
}

function importFromForm(values: ImportFormValues) {
  return { issues: values.issues };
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
  const form = useAppForm({
    defaultValues: { issues: [] } as ImportFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.ProjectModel.import,
        importFromForm,
        { fields: { issues: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onImport(importFromForm(value).issues, setError);
    },
  });
  const count = useStore(form.store, (state) => state.values.issues.length);
  const [filter, setFilter] = useState("");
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
      testId="project-import-dialog"
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid>
          <Field label="Filter">
            <Input
              value={filter}
              onChange={(event) => setFilter(event.currentTarget.value)}
              placeholder="Title or key"
              data-testid="project-import-filter"
            />
          </Field>
          {query.isLoading ? (
            <EmptyState>Loading issues…</EmptyState>
          ) : query.isError ? (
            <Notice tone="danger">{errorMessage(query.error)}</Notice>
          ) : issues.length ? (
            <form.Field name="issues">
              {(field) => (
                <CheckboxList>
                  {issues.map((found) => (
                    <Checkbox
                      key={found.issue.url}
                      // Keyed by the issue's key, e.g. acme/pumps#1 or OPS-7.
                      data-testid={`project-import-issue-${found.issue.key}`}
                      checked={
                        Boolean(found.taskId) ||
                        field.state.value.includes(found.issue.url)
                      }
                      disabled={Boolean(found.taskId)}
                      onChange={(event) => {
                        const rest = field.state.value.filter(
                          (url) => url !== found.issue.url,
                        );
                        field.handleChange(
                          event.currentTarget.checked
                            ? [...rest, found.issue.url]
                            : rest,
                        );
                      }}
                      label={`${found.issue.key} · ${found.title}`}
                      hint={found.taskId ? "Already a task" : found.status}
                    />
                  ))}
                </CheckboxList>
              )}
            </form.Field>
          ) : (
            <EmptyState>No open issues found.</EmptyState>
          )}
          <form.AppForm>
            <form.FormErrors error={error} />
            <FormActions>
              <Button onClick={onCancel}>Cancel</Button>
              <form.SubmitButton
                disabled={saving || !count}
                testId="project-import-submit"
              >
                Import {count || ""} issue{count === 1 ? "" : "s"}
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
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
