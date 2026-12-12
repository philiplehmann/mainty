import { and, eq, isNotNull, isNull, ne, or } from "drizzle-orm";
import { toClock } from "../../shared/dates";
import { entryMinutes } from "../../shared/timesheet";
import { db } from "../db/connection";
import { projects, projectTasks, teamMembers, timeEntries } from "../db/schema";
import { log } from "../logger";
import {
  type Connection,
  jiraCredentials,
  loadConnection,
} from "./connections";
import { TrackerError } from "./http";
import { deleteJiraWorklog, jiraStarted, saveJiraWorklog } from "./jira";

/**
 * Finished time booked to a Jira-linked task of a project with "log work" on
 * becomes a worklog on that issue, written by the connected Jira account.
 * Entries remember the issue and worklog, so edits update it and deletions or
 * re-bookings remove it. Turning "log work" off stops logging new entries;
 * entries already logged keep their worklog in step. Failures are kept on the
 * entry and retried by sync.
 */

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : "Jira failed.").slice(
    0,
    300,
  );
}

/** The worklog's issue when the entry belongs on one with this connection. */
function issueKeyFor(
  connection: Connection | null,
  row: {
    endTime: string | null;
    logWork: boolean | null;
    worklogIssueKey: string | null;
    issueProvider: string | null;
    issueKey: string | null;
    issueUrl: string | null;
  },
): string | null {
  if (
    !connection?.baseUrl ||
    !row.endTime ||
    !(row.logWork || row.worklogIssueKey === row.issueKey) ||
    row.issueProvider !== "jira" ||
    !row.issueKey ||
    !row.issueUrl?.startsWith(`${connection.baseUrl}/browse/`)
  )
    return null;
  return row.issueKey;
}

/** Brings the entry's worklog in line with the entry. Returns false when Jira failed. */
export async function reconcileWorklog(
  orgId: string,
  entryId: string,
  known?: Connection | null,
): Promise<boolean> {
  const [row] = await db
    .select({
      date: timeEntries.date,
      startTime: timeEntries.startTime,
      endTime: timeEntries.endTime,
      comment: timeEntries.comment,
      worklogIssueKey: timeEntries.worklogIssueKey,
      worklogId: timeEntries.worklogId,
      worklogError: timeEntries.worklogError,
      member: teamMembers.name,
      logWork: projects.logWork,
      issueProvider: projectTasks.issueProvider,
      issueKey: projectTasks.issueKey,
      issueUrl: projectTasks.issueUrl,
    })
    .from(timeEntries)
    .innerJoin(teamMembers, eq(teamMembers.id, timeEntries.memberId))
    .leftJoin(projects, eq(projects.id, timeEntries.projectId))
    .leftJoin(projectTasks, eq(projectTasks.id, timeEntries.taskId))
    .where(
      and(eq(timeEntries.id, entryId), eq(timeEntries.organizationId, orgId)),
    );
  if (!row) return true;
  const connection =
    known === undefined ? await loadConnection(orgId, "jira") : known;
  const wanted = issueKeyFor(connection, row);
  if (!wanted && !row.worklogIssueKey && !row.worklogError) return true;
  if (!connection) return true;
  const credentials = jiraCredentials(connection);
  let worklogId = row.worklogId;
  try {
    if (worklogId && row.worklogIssueKey && row.worklogIssueKey !== wanted) {
      await deleteJiraWorklog(
        credentials,
        row.worklogIssueKey,
        worklogId,
      ).catch((error: unknown) => {
        if (!(error instanceof TrackerError && error.status === 404))
          throw error;
      });
      worklogId = null;
    }
    if (wanted) {
      const start = toClock(row.startTime);
      const input = {
        started: jiraStarted(row.date, start, connection.timeZone),
        timeSpentSeconds:
          entryMinutes({
            startTime: start,
            endTime: row.endTime && toClock(row.endTime),
          }) * 60,
        comment: `${row.member}${row.comment ? `: ${row.comment}` : ""} (Mainty)`,
      };
      worklogId = await saveJiraWorklog(
        credentials,
        wanted,
        worklogId,
        input,
      ).catch((error: unknown) => {
        // The worklog was deleted in Jira: log the time again.
        if (worklogId && error instanceof TrackerError && error.status === 404)
          return saveJiraWorklog(credentials, wanted, null, input);
        throw error;
      });
    }
    await db
      .update(timeEntries)
      .set({
        worklogIssueKey: wanted,
        worklogId: wanted ? worklogId : null,
        worklogError: null,
      })
      .where(eq(timeEntries.id, entryId));
    return true;
  } catch (error) {
    await db
      .update(timeEntries)
      .set({
        worklogIssueKey: wanted ?? row.worklogIssueKey,
        worklogId,
        worklogError: errorText(error),
      })
      .where(eq(timeEntries.id, entryId));
    return false;
  }
}

/** Removes the worklog of a deleted entry; best effort. */
export async function removeWorklog(
  orgId: string,
  issueKey: string | null,
  worklogId: string | null,
): Promise<void> {
  if (!issueKey || !worklogId) return;
  const connection = await loadConnection(orgId, "jira");
  if (!connection) return;
  await deleteJiraWorklog(
    jiraCredentials(connection),
    issueKey,
    worklogId,
  ).catch((error: unknown) => {
    log.warn("Unable to delete Jira worklog", {
      issueKey,
      worklogId,
      error,
    });
  });
}

/** Pushes the project's entries that aren't (correctly) logged yet. */
export async function pushProjectWorklogs(
  orgId: string,
  projectId: string,
): Promise<{ logged: number; failed: number }> {
  const connection = await loadConnection(orgId, "jira");
  if (!connection) return { logged: 0, failed: 0 };
  const rows = await db
    .select({ id: timeEntries.id })
    .from(timeEntries)
    .leftJoin(projectTasks, eq(projectTasks.id, timeEntries.taskId))
    .where(
      and(
        eq(timeEntries.organizationId, orgId),
        eq(timeEntries.projectId, projectId),
        isNotNull(timeEntries.endTime),
        or(
          isNotNull(timeEntries.worklogError),
          and(
            eq(projectTasks.issueProvider, "jira"),
            or(
              isNull(timeEntries.worklogId),
              isNull(timeEntries.worklogIssueKey),
              ne(timeEntries.worklogIssueKey, projectTasks.issueKey),
            ),
          ),
          and(isNotNull(timeEntries.worklogId), isNull(projectTasks.issueKey)),
        ),
      ),
    )
    .limit(200);
  let logged = 0;
  let failed = 0;
  for (const { id } of rows)
    if (await reconcileWorklog(orgId, id, connection)) logged++;
    else failed++;
  return { logged, failed };
}
