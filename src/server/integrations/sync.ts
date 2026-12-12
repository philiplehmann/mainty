import { and, eq } from "drizzle-orm";
import { parseIssueReference } from "../../shared/issues";
import type {
  Actor,
  IssueDetails,
  IssueLink,
  IssueProvider,
  Project,
  ProjectTask,
  SyncResult,
  TrackerIssue,
} from "../../shared/types";
import { RequestError } from "../api/utils/errors";
import { recordAudit } from "../db/audit";
import { db, type Executor } from "../db/connection";
import { projects, projectTasks } from "../db/schema";
import {
  type Connection,
  jiraCredentials,
  loadConnection,
  recordSync,
  trackerNames,
} from "./connections";
import { githubIssue, githubOpenIssues } from "./github";
import { TrackerError } from "./http";
import { jiraIssue, jiraIssuesByKey, jiraOpenIssues } from "./jira";
import { pushProjectWorklogs } from "./worklogs";

type TaskRow = typeof projectTasks.$inferSelect;

/** Who changes tasks during syncs and webhooks, for the audit log. */
function trackerActor(provider: IssueProvider): Actor {
  return { userId: null, name: trackerNames[provider] };
}

function failure(error: unknown): RequestError {
  if (error instanceof RequestError) return error;
  return new RequestError(
    error instanceof TrackerError && error.status === 404 ? 404 : 409,
    error instanceof Error ? error.message : "The tracker failed.",
  );
}

/**
 * The connection to use for a project's or issue's tracker. GitHub works
 * without one for public repositories; Jira needs the issue's site connected.
 */
async function connectionFor(
  orgId: string,
  provider: IssueProvider,
  url: string | null,
): Promise<Connection | null> {
  const connection = await loadConnection(orgId, provider);
  if (provider === "github") return connection;
  if (!connection)
    throw new RequestError(409, "Connect Jira under Integrations first.");
  if (url !== null && !url.startsWith(`${connection.baseUrl}/`))
    throw new RequestError(
      409,
      `Only issues on the connected Jira site (${connection.baseUrl}) can be read.`,
    );
  return connection;
}

async function issueDetails(
  orgId: string,
  link: IssueLink,
): Promise<IssueDetails> {
  const connection = await connectionFor(orgId, link.provider, link.url);
  return link.provider === "github"
    ? githubIssue(connection?.token ?? null, link.key)
    : jiraIssue(jiraCredentials(connection as Connection), link.key);
}

/** An issue's title and status, or null when the tracker can't tell. */
export async function lookupIssueDetails(
  orgId: string,
  link: IssueLink,
): Promise<IssueDetails | null> {
  try {
    return await issueDetails(orgId, link);
  } catch {
    return null;
  }
}

async function openIssues(
  orgId: string,
  project: Project,
): Promise<(IssueDetails & { issue: IssueLink })[]> {
  const source = project.issueSource;
  if (!source)
    throw new RequestError(400, "Choose the project's issue tracker first.");
  const connection = await connectionFor(
    orgId,
    source.provider,
    source.baseUrl ? `${source.baseUrl}/` : null,
  );
  return source.provider === "github"
    ? githubOpenIssues(connection?.token ?? null, source.project)
    : jiraOpenIssues(jiraCredentials(connection as Connection), source.project);
}

async function projectTaskRows(
  executor: Executor,
  projectId: string,
): Promise<TaskRow[]> {
  return executor
    .select()
    .from(projectTasks)
    .where(eq(projectTasks.projectId, projectId));
}

/** Open issues of the project's tracker, marked with the tasks already linked to them. */
export async function listTrackerIssues(
  orgId: string,
  project: Project,
): Promise<TrackerIssue[]> {
  try {
    const [issues, tasks] = await Promise.all([
      openIssues(orgId, project),
      projectTaskRows(db, project.id),
    ]);
    return issues.map((found) => ({
      ...found,
      taskId:
        tasks.find(
          (task) =>
            task.issueProvider === found.issue.provider &&
            task.issueKey === found.issue.key,
        )?.id ?? null,
    }));
  } catch (error) {
    throw failure(error);
  }
}

function newTask(
  orgId: string,
  projectId: string,
  issue: IssueLink,
  details: IssueDetails,
) {
  return {
    id: `project-task-${crypto.randomUUID()}`,
    organizationId: orgId,
    projectId,
    name: details.title.trim().slice(0, 200) || issue.key,
    done: details.closed,
    issueProvider: issue.provider,
    issueKey: issue.key,
    issueUrl: issue.url,
    issueStatus: details.status.slice(0, 100),
  };
}

function toTask(row: ReturnType<typeof newTask>): ProjectTask {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    done: row.done,
    issue: {
      provider: row.issueProvider,
      key: row.issueKey,
      url: row.issueUrl,
    },
    issueStatus: row.issueStatus,
  };
}

/** Adds issues as tasks; issues already linked in the project are skipped. */
async function insertIssueTasks(
  executor: Executor,
  orgId: string,
  actor: Actor,
  project: Project,
  issues: (IssueDetails & { issue: IssueLink })[],
): Promise<ProjectTask[]> {
  const existing = await projectTaskRows(executor, project.id);
  const linked = new Set(
    existing.map((task) => `${task.issueProvider}|${task.issueKey}`),
  );
  const rows = issues
    .filter(
      (found) => !linked.has(`${found.issue.provider}|${found.issue.key}`),
    )
    .map((found) => newTask(orgId, project.id, found.issue, found));
  if (!rows.length) return [];
  await executor.insert(projectTasks).values(rows);
  await recordAudit(
    executor,
    orgId,
    actor,
    rows.map((row) => ({
      action: "project_task.imported",
      entityType: "project",
      entityId: row.id,
      summary: `Imported ${row.issueKey} as the task ${row.name} in ${project.name}`,
      changes: { after: toTask(row) },
    })),
  );
  return rows.map(toTask);
}

/** Imports the chosen issues (URLs or references) as tasks of the project. */
export async function importIssues(
  orgId: string,
  actor: Actor,
  project: Project,
  references: string[],
): Promise<ProjectTask[]> {
  const links = references.map((reference) => {
    const link = parseIssueReference(reference, project.issueSource);
    if (!link) throw new RequestError(400, `${reference} is not an issue.`);
    return link;
  });
  try {
    const found = await Promise.all(
      links.map(async (issue) => ({
        issue,
        ...(await issueDetails(orgId, issue)),
      })),
    );
    return await db.transaction((tx) =>
      insertIssueTasks(tx, orgId, actor, project, found),
    );
  } catch (error) {
    throw failure(error);
  }
}

/** Copies an issue's title and status onto linked tasks. Returns how many changed. */
async function applyDetails(
  executor: Executor,
  orgId: string,
  actor: Actor,
  tasks: TaskRow[],
  details: IssueDetails,
): Promise<number> {
  let changed = 0;
  for (const task of tasks) {
    const next = {
      name: details.title.trim().slice(0, 200) || task.name,
      issueStatus: details.status.slice(0, 100),
      done: details.closed,
    };
    const changes = Object.fromEntries(
      (["name", "issueStatus", "done"] as const)
        .filter((field) => task[field] !== next[field])
        .map((field) => [field, { from: task[field], to: next[field] }]),
    );
    if (!Object.keys(changes).length) continue;
    await executor
      .update(projectTasks)
      .set(next)
      .where(eq(projectTasks.id, task.id));
    await recordAudit(executor, orgId, actor, [
      {
        action: "project_task.synced",
        entityType: "project",
        entityId: task.id,
        summary: `Updated the task ${next.name} from ${task.issueKey}`,
        changes,
      },
    ]);
    changed++;
  }
  return changed;
}

/**
 * Refreshes the project's linked tasks from the tracker, imports new open
 * issues when the project asks for it, and logs pending Jira worklogs.
 */
export async function syncProject(
  orgId: string,
  actor: Actor,
  project: Project,
): Promise<SyncResult> {
  const source = project.issueSource;
  if (!source)
    throw new RequestError(400, "Choose the project's issue tracker first.");
  const result: SyncResult = { created: 0, updated: 0, worklogs: 0, failed: 0 };
  let connection: Connection | null = null;
  try {
    connection = await connectionFor(
      orgId,
      source.provider,
      source.baseUrl ? `${source.baseUrl}/` : null,
    );
    const tasks = (await projectTaskRows(db, project.id)).filter(
      (task) => task.issueProvider === source.provider && task.issueKey,
    );
    const keys = [...new Set(tasks.map((task) => task.issueKey as string))];
    const fresh = new Map<string, IssueDetails>();
    if (source.provider === "jira") {
      const credentials = jiraCredentials(connection as Connection);
      const onSite = keys.filter((key) =>
        tasks.some(
          (task) =>
            task.issueKey === key &&
            task.issueUrl?.startsWith(`${credentials.baseUrl}/`),
        ),
      );
      for (let index = 0; index < onSite.length; index += 50)
        for (const found of await jiraIssuesByKey(
          credentials,
          onSite.slice(index, index + 50),
        ))
          fresh.set(found.issue.key, found);
    } else
      for (const key of keys.slice(0, 100))
        try {
          fresh.set(key, await githubIssue(connection?.token ?? null, key));
        } catch (error) {
          if (!(error instanceof TrackerError && error.status === 404))
            throw error;
          fresh.set(key, { title: "", status: "deleted", closed: true });
        }
    const open = project.autoImport ? await openIssues(orgId, project) : [];
    await db.transaction(async (tx) => {
      const sourceActor = trackerActor(source.provider);
      for (const [key, details] of fresh)
        result.updated += await applyDetails(
          tx,
          orgId,
          sourceActor,
          tasks.filter((task) => task.issueKey === key),
          details,
        );
      result.created = (
        await insertIssueTasks(tx, orgId, sourceActor, project, open)
      ).length;
    });
    const worklogs = await pushProjectWorklogs(orgId, project.id);
    result.worklogs = worklogs.logged;
    result.failed = worklogs.failed;
    if (connection) await recordSync(connection.id, null);
    await recordAudit(db, orgId, actor, [
      {
        action: "project.synced",
        entityType: "project",
        entityId: project.id,
        summary: `Synced ${project.name} with ${trackerNames[source.provider]}: ${result.created} imported, ${result.updated} updated, ${result.worklogs} worklogs`,
        changes: null,
      },
    ]);
    return result;
  } catch (error) {
    const reason = failure(error);
    if (connection) await recordSync(connection.id, reason.message);
    throw reason;
  }
}

/**
 * Applies a webhook delivery: updates every task linked to the issue in the
 * connection's organization and, for new issues, adds a task to projects that
 * import automatically from that repository or Jira project.
 */
export async function applyIssueEvent(
  connection: Connection,
  key: string,
  created: boolean,
  details: IssueDetails,
): Promise<{ updated: number; created: number }> {
  const orgId = connection.organizationId;
  const actor = trackerActor(connection.provider);
  const link: IssueLink =
    connection.provider === "github"
      ? {
          provider: "github",
          key,
          url: `https://github.com/${key.replace("#", "/issues/")}`,
        }
      : {
          provider: "jira",
          key,
          url: `${connection.baseUrl}/browse/${key}`,
        };
  const sourceProject =
    connection.provider === "github"
      ? key.split("#")[0]
      : key.slice(0, key.lastIndexOf("-"));
  return db.transaction(async (tx) => {
    const tasks = (
      await tx
        .select()
        .from(projectTasks)
        .where(
          and(
            eq(projectTasks.organizationId, orgId),
            eq(projectTasks.issueProvider, connection.provider),
            eq(projectTasks.issueKey, key),
          ),
        )
    ).filter((task) => task.issueUrl === link.url);
    const updated = await applyDetails(tx, orgId, actor, tasks, details);
    let added = 0;
    if (created && !details.closed) {
      const candidates = await tx
        .select()
        .from(projects)
        .where(
          and(
            eq(projects.organizationId, orgId),
            eq(projects.autoImport, true),
            eq(projects.archived, false),
            eq(projects.issueProvider, connection.provider),
            eq(projects.issueProject, sourceProject),
          ),
        );
      for (const row of candidates) {
        if (
          connection.provider === "jira" &&
          row.issueBaseUrl !== connection.baseUrl
        )
          continue;
        added += (
          await insertIssueTasks(
            tx,
            orgId,
            actor,
            {
              id: row.id,
              name: row.name,
              client: row.client,
              description: row.description,
              archived: row.archived,
              autoImport: row.autoImport,
              logWork: row.logWork,
              issueSource: null,
            },
            [{ issue: link, ...details }],
          )
        ).length;
      }
    }
    return { updated, created: added };
  });
}
