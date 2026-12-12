import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import {
  issueSourceError,
  parseIssueReference,
} from "../../../../shared/issues";
import type {
  IssueDetails,
  IssueLink,
  IssueSource,
  Project,
  ProjectCatalog,
  ProjectTask,
  SyncResult,
  TrackerIssue,
  Viewer,
} from "../../../../shared/types";
import { recordAudit } from "../../../db/audit";
import { db, type Executor } from "../../../db/connection";
import { isUniqueViolation } from "../../../db/organizations";
import { projects, projectTasks, timeEntries } from "../../../db/schema";
import {
  importIssues,
  listTrackerIssues,
  lookupIssueDetails,
  syncProject,
} from "../../../integrations/sync";
import { pushProjectWorklogs } from "../../../integrations/worklogs";
import { RequestError } from "../../utils/errors";
import { actorOf } from "../state/service";

type ProjectRow = typeof projects.$inferSelect;
type TaskRow = typeof projectTasks.$inferSelect;

function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    client: row.client,
    description: row.description,
    archived: row.archived,
    autoImport: row.autoImport,
    logWork: row.logWork,
    issueSource:
      row.issueProvider && row.issueProject
        ? {
            provider: row.issueProvider,
            project: row.issueProject,
            baseUrl: row.issueBaseUrl,
          }
        : null,
  };
}

function toTask(row: TaskRow): ProjectTask {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    done: row.done,
    issue:
      row.issueProvider && row.issueKey && row.issueUrl
        ? { provider: row.issueProvider, key: row.issueKey, url: row.issueUrl }
        : null,
    issueStatus: row.issueStatus,
  };
}

/** Projects with their tasks and booked minutes: everyone's for administrators, the viewer's own otherwise. */
export async function listProjects(
  orgId: string,
  viewer: Viewer,
): Promise<ProjectCatalog> {
  const [projectRows, taskRows, totals] = await Promise.all([
    db
      .select()
      .from(projects)
      .where(eq(projects.organizationId, orgId))
      .orderBy(asc(sql`lower(${projects.name})`)),
    db
      .select()
      .from(projectTasks)
      .where(eq(projectTasks.organizationId, orgId))
      .orderBy(asc(projectTasks.createdAt), asc(projectTasks.id)),
    db
      .select({
        projectId: timeEntries.projectId,
        taskId: timeEntries.taskId,
        minutes: sql<number>`sum(extract(epoch from (${timeEntries.endTime} - ${timeEntries.startTime})) / 60)::int`,
      })
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.organizationId, orgId),
          isNotNull(timeEntries.projectId),
          isNotNull(timeEntries.endTime),
          viewer.isAdmin
            ? undefined
            : eq(timeEntries.memberId, viewer.teamMemberId),
        ),
      )
      .groupBy(timeEntries.projectId, timeEntries.taskId),
  ]);
  const minutes: Record<string, number> = {};
  for (const row of totals) {
    const value = Number(row.minutes);
    if (row.projectId)
      minutes[row.projectId] = (minutes[row.projectId] ?? 0) + value;
    if (row.taskId) minutes[row.taskId] = (minutes[row.taskId] ?? 0) + value;
  }
  return {
    projects: projectRows.map(toProject),
    tasks: taskRows.map(toTask),
    minutes,
  };
}

async function findProject(
  executor: Executor,
  orgId: string,
  id: string,
): Promise<Project | null> {
  const [row] = await executor
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.organizationId, orgId)));
  return row ? toProject(row) : null;
}

async function findTask(
  executor: Executor,
  orgId: string,
  projectId: string,
  id: string,
): Promise<ProjectTask | null> {
  const [row] = await executor
    .select()
    .from(projectTasks)
    .where(
      and(
        eq(projectTasks.id, id),
        eq(projectTasks.organizationId, orgId),
        eq(projectTasks.projectId, projectId),
      ),
    );
  return row ? toTask(row) : null;
}

/** Whether the ID is free in every organization (record IDs are global). */
async function idTaken(
  executor: Executor,
  table: typeof projects | typeof projectTasks,
  id: string,
): Promise<boolean> {
  const [row] = await executor
    .select({ id: table.id })
    .from(table)
    .where(eq(table.id, id));
  return Boolean(row);
}

function cleanSource(source: IssueSource | null): IssueSource | null {
  if (!source) return null;
  const clean: IssueSource = {
    provider: source.provider,
    project: source.project.trim(),
    baseUrl:
      source.provider === "jira"
        ? (source.baseUrl ?? "").trim().replace(/\/+$/, "").toLowerCase()
        : null,
  };
  const error = issueSourceError(clean);
  if (error) throw new RequestError(400, error);
  return clean;
}

function changedFields<T extends object>(
  before: T,
  after: T,
): Record<string, { from: unknown; to: unknown }> {
  return Object.fromEntries(
    (Object.keys(after) as (keyof T)[])
      .filter(
        (field) =>
          JSON.stringify(before[field]) !== JSON.stringify(after[field]),
      )
      .map((field) => [field, { from: before[field], to: after[field] }]),
  );
}

export async function saveProject(
  orgId: string,
  viewer: Viewer,
  input: Project,
  isNew: boolean,
): Promise<Project> {
  const project: Project = {
    id: input.id,
    name: input.name.trim(),
    client: input.client.trim(),
    description: input.description.trim(),
    archived: input.archived,
    issueSource: cleanSource(input.issueSource),
    autoImport: input.autoImport && Boolean(input.issueSource),
    logWork: input.logWork && input.issueSource?.provider === "jira",
  };
  if (!project.name) throw new RequestError(400, "Enter a project name.");
  const values = {
    name: project.name,
    client: project.client,
    description: project.description,
    archived: project.archived,
    autoImport: project.autoImport,
    logWork: project.logWork,
    issueProvider: project.issueSource?.provider ?? null,
    issueProject: project.issueSource?.project ?? null,
    issueBaseUrl: project.issueSource?.baseUrl ?? null,
  };
  try {
    await db.transaction(async (tx) => {
      if (isNew) {
        if (await idTaken(tx, projects, project.id))
          throw new RequestError(409, "This project ID is already in use.");
        await tx
          .insert(projects)
          .values({ id: project.id, organizationId: orgId, ...values });
        await recordAudit(tx, orgId, actorOf(viewer), [
          {
            action: "project.created",
            entityType: "project",
            entityId: project.id,
            summary: `Created the project ${project.name}`,
            changes: { after: project },
          },
        ]);
        return;
      }
      const existing = await findProject(tx, orgId, project.id);
      if (!existing) throw new RequestError(404, "Project not found.");
      await tx.update(projects).set(values).where(eq(projects.id, project.id));
      const changes = changedFields(existing, project);
      if (Object.keys(changes).length)
        await recordAudit(tx, orgId, actorOf(viewer), [
          {
            action: "project.updated",
            entityType: "project",
            entityId: project.id,
            summary: `Changed the project ${project.name}`,
            changes,
          },
        ]);
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new RequestError(409, "Another project already has this name.");
    throw error;
  }
  return project;
}

async function hasTime(
  executor: Executor,
  column: typeof timeEntries.projectId | typeof timeEntries.taskId,
  id: string,
): Promise<boolean> {
  const [row] = await executor
    .select({ id: timeEntries.id })
    .from(timeEntries)
    .where(eq(column, id))
    .limit(1);
  return Boolean(row);
}

/** Deletes a project and its tasks, unless time was booked to it. */
export async function deleteProject(
  orgId: string,
  viewer: Viewer,
  id: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const existing = await findProject(tx, orgId, id);
    if (!existing) throw new RequestError(404, "Project not found.");
    if (await hasTime(tx, timeEntries.projectId, id))
      throw new RequestError(
        409,
        "This project has tracked time. Archive it instead of deleting it.",
      );
    await tx.delete(projectTasks).where(eq(projectTasks.projectId, id));
    await tx.delete(projects).where(eq(projects.id, id));
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "project.deleted",
        entityType: "project",
        entityId: id,
        summary: `Deleted the project ${existing.name}`,
        changes: { before: existing },
      },
    ]);
  });
}

function readIssue(reference: string, project: Project): IssueLink | null {
  if (!reference.trim()) return null;
  const issue = parseIssueReference(reference, project.issueSource);
  if (!issue)
    throw new RequestError(
      400,
      project.issueSource
        ? "Enter a GitHub or Jira issue URL, or an issue number or key of this project's tracker."
        : "Enter a GitHub or Jira issue URL, or owner/repo#number.",
    );
  return issue;
}

export async function saveTask(
  orgId: string,
  viewer: Viewer,
  projectId: string,
  input: { id: string; name: string; done: boolean; issue: string },
  isNew: boolean,
): Promise<ProjectTask> {
  const project = await findProject(db, orgId, projectId);
  if (!project) throw new RequestError(404, "Project not found.");
  const task: ProjectTask = {
    id: input.id,
    projectId,
    name: input.name.trim(),
    done: input.done,
    issue: readIssue(input.issue, project),
    issueStatus: "",
  };
  if (!task.name) throw new RequestError(400, "Enter a task name.");
  let issueChanged = false;
  const values = {
    name: task.name,
    done: task.done,
    issueProvider: task.issue?.provider ?? null,
    issueKey: task.issue?.key ?? null,
    issueUrl: task.issue?.url ?? null,
  };
  const label = `${task.name} in ${project.name}`;
  try {
    await db.transaction(async (tx) => {
      if (isNew) {
        if (await idTaken(tx, projectTasks, task.id))
          throw new RequestError(409, "This task ID is already in use.");
        await tx
          .insert(projectTasks)
          .values({ id: task.id, organizationId: orgId, projectId, ...values });
        await recordAudit(tx, orgId, actorOf(viewer), [
          {
            action: "project_task.created",
            entityType: "project",
            entityId: task.id,
            summary: `Added the task ${label}`,
            changes: { after: task },
          },
        ]);
        return;
      }
      const existing = await findTask(tx, orgId, projectId, task.id);
      if (!existing) throw new RequestError(404, "Task not found.");
      issueChanged = existing.issue?.url !== task.issue?.url;
      // The status is the tracker's; it stays until the issue changes.
      task.issueStatus = issueChanged ? "" : existing.issueStatus;
      await tx
        .update(projectTasks)
        .set({ ...values, issueStatus: task.issueStatus })
        .where(eq(projectTasks.id, task.id));
      const changes = changedFields(existing, task);
      if (Object.keys(changes).length)
        await recordAudit(tx, orgId, actorOf(viewer), [
          {
            action: "project_task.updated",
            entityType: "project",
            entityId: task.id,
            summary: `Changed the task ${label}`,
            changes,
          },
        ]);
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new RequestError(
        409,
        "Another task in this project is already linked to this issue.",
      );
    throw error;
  }
  // Time already booked to the task follows it to the new issue in Jira.
  if (issueChanged) await pushProjectWorklogs(orgId, projectId);
  return task;
}

/** Deletes a task, unless time was booked to it. */
export async function deleteTask(
  orgId: string,
  viewer: Viewer,
  projectId: string,
  id: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const existing = await findTask(tx, orgId, projectId, id);
    if (!existing) throw new RequestError(404, "Task not found.");
    if (await hasTime(tx, timeEntries.taskId, id))
      throw new RequestError(
        409,
        "This task has tracked time. Mark it done instead of deleting it.",
      );
    await tx.delete(projectTasks).where(eq(projectTasks.id, id));
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "project_task.deleted",
        entityType: "project",
        entityId: id,
        summary: `Removed the task ${existing.name}`,
        changes: { before: existing },
      },
    ]);
  });
}

/** Reads an issue reference and, where the tracker is reachable, its title. */
export async function lookupIssueFor(
  orgId: string,
  input: { projectId?: string; issue: string },
): Promise<{ issue: IssueLink; details: IssueDetails | null }> {
  const project = input.projectId
    ? await findProject(db, orgId, input.projectId)
    : null;
  if (input.projectId && !project)
    throw new RequestError(404, "Project not found.");
  const issue = parseIssueReference(input.issue, project?.issueSource ?? null);
  if (!issue) throw new RequestError(400, "This is not a recognized issue.");
  return { issue, details: await lookupIssueDetails(orgId, issue) };
}

async function requireProject(orgId: string, id: string): Promise<Project> {
  const project = await findProject(db, orgId, id);
  if (!project) throw new RequestError(404, "Project not found.");
  return project;
}

/** Open issues in the project's tracker, to choose some to import. */
export async function projectIssues(
  orgId: string,
  projectId: string,
): Promise<TrackerIssue[]> {
  return listTrackerIssues(orgId, await requireProject(orgId, projectId));
}

export async function importProjectIssues(
  orgId: string,
  viewer: Viewer,
  projectId: string,
  issues: string[],
): Promise<ProjectTask[]> {
  const project = await requireProject(orgId, projectId);
  if (project.archived)
    throw new RequestError(400, "Archived projects take no new tasks.");
  return importIssues(orgId, actorOf(viewer), project, issues);
}

export async function syncProjectNow(
  orgId: string,
  viewer: Viewer,
  projectId: string,
): Promise<SyncResult> {
  return syncProject(
    orgId,
    actorOf(viewer),
    await requireProject(orgId, projectId),
  );
}
