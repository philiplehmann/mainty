import { and, asc, eq, gte, isNull, lte } from "drizzle-orm";
import { isValidTime } from "../../../../shared/availability";
import { addDaysISO, isValidISODate } from "../../../../shared/dates";
import {
  entryMinutes,
  overlappingEntry,
  type TimeReport,
  targetMinutes,
} from "../../../../shared/timesheet";
import type { Actor, TimeEntry, Viewer } from "../../../../shared/types";
import { recordAudit } from "../../../db/audit";
import { db, type Executor } from "../../../db/connection";
import { loadState } from "../../../db/repository";
import {
  projects,
  projectTasks,
  teamMembers,
  timeEntries,
} from "../../../db/schema";
import {
  reconcileWorklog,
  removeWorklog,
} from "../../../integrations/worklogs";
import { balancesFor } from "../../../time-summary";
import { RequestError } from "../../utils/errors";
import { actorOf } from "../state/service";

type Row = typeof timeEntries.$inferSelect;

function toEntry(row: Row): TimeEntry {
  return {
    id: row.id,
    memberId: row.memberId,
    date: row.date,
    startTime: row.startTime.slice(0, 5),
    endTime: row.endTime?.slice(0, 5) ?? null,
    comment: row.comment,
    projectId: row.projectId,
    taskId: row.taskId,
    worklog: row.worklogIssueKey
      ? {
          issueKey: row.worklogIssueKey,
          logged: Boolean(row.worklogId) && !row.worklogError,
          error: row.worklogError,
        }
      : null,
  };
}

/** Request bodies may leave out the project and task. */
export function withBooking<
  T extends { projectId?: string | null; taskId?: string | null },
>(input: T): T & { projectId: string | null; taskId: string | null } {
  return {
    ...input,
    projectId: input.projectId ?? null,
    taskId: input.taskId ?? null,
  };
}

/**
 * The project and task must belong to the organization, the task to the
 * project. New bookings can't go to archived projects or done tasks; entries
 * that already had them keep them.
 */
async function assertBooking(
  executor: Executor,
  orgId: string,
  entry: Pick<TimeEntry, "projectId" | "taskId">,
  existing?: Pick<TimeEntry, "projectId" | "taskId">,
): Promise<void> {
  if (entry.taskId && !entry.projectId)
    throw new RequestError(400, "Choose the task's project.");
  if (!entry.projectId) return;
  const [project] = await executor
    .select({ archived: projects.archived })
    .from(projects)
    .where(
      and(eq(projects.id, entry.projectId), eq(projects.organizationId, orgId)),
    );
  if (!project) throw new RequestError(404, "Project not found.");
  if (project.archived && existing?.projectId !== entry.projectId)
    throw new RequestError(
      400,
      "This project is archived and takes no new time.",
    );
  if (!entry.taskId) return;
  const [task] = await executor
    .select({ projectId: projectTasks.projectId, done: projectTasks.done })
    .from(projectTasks)
    .where(
      and(
        eq(projectTasks.id, entry.taskId),
        eq(projectTasks.organizationId, orgId),
      ),
    );
  if (!task || task.projectId !== entry.projectId)
    throw new RequestError(404, "Task not found in this project.");
  if (task.done && existing?.taskId !== entry.taskId)
    throw new RequestError(400, "This task is done and takes no new time.");
}

function label(entry: TimeEntry, name: string): string {
  return `time for ${name} on ${entry.date} (${entry.startTime}–${entry.endTime ?? "running"})`;
}

/** Members manage their own time; administrators anyone's. Returns the member's name. */
async function authorize(
  orgId: string,
  viewer: Viewer,
  memberId: string,
): Promise<string> {
  if (!viewer.isAdmin && memberId !== viewer.teamMemberId)
    throw new RequestError(403, "Team members may only track their own time.");
  const [member] = await db
    .select({ name: teamMembers.name })
    .from(teamMembers)
    .where(
      and(eq(teamMembers.id, memberId), eq(teamMembers.organizationId, orgId)),
    );
  if (!member) throw new RequestError(404, "Team member not found.");
  return member.name;
}

function validate(
  entry: Pick<TimeEntry, "date" | "startTime" | "endTime" | "comment">,
): void {
  if (!isValidISODate(entry.date))
    throw new RequestError(400, "Choose a valid date.");
  if (!isValidTime(entry.startTime))
    throw new RequestError(400, "Enter a start time as HH:MM.");
  if (
    entry.endTime !== null &&
    ((entry.endTime !== "24:00" && !isValidTime(entry.endTime)) ||
      entry.endTime <= entry.startTime)
  )
    throw new RequestError(400, "The end time must be after the start time.");
  if (entry.comment !== entry.comment.trim() || entry.comment.length > 500)
    throw new RequestError(
      400,
      "Comments must be 500 characters or fewer, without surrounding spaces.",
    );
}

async function entriesOn(
  executor: Executor,
  memberId: string,
  date: string,
): Promise<TimeEntry[]> {
  const rows = await executor
    .select()
    .from(timeEntries)
    .where(and(eq(timeEntries.memberId, memberId), eq(timeEntries.date, date)));
  return rows.map(toEntry);
}

async function assertNoOverlap(
  executor: Executor,
  entry: Pick<TimeEntry, "memberId" | "date" | "startTime" | "endTime">,
  ignoreId?: string,
): Promise<void> {
  const clash = overlappingEntry(
    await entriesOn(executor, entry.memberId, entry.date),
    entry,
    ignoreId,
  );
  if (clash)
    throw new RequestError(
      409,
      `This overlaps the entry from ${clash.startTime} to ${clash.endTime ?? "now (running)"}.`,
    );
}

async function findEntry(orgId: string, id: string): Promise<TimeEntry> {
  const [row] = await db
    .select()
    .from(timeEntries)
    .where(and(eq(timeEntries.id, id), eq(timeEntries.organizationId, orgId)));
  if (!row) throw new RequestError(404, "Time entry not found.");
  return toEntry(row);
}

async function runningEntry(
  executor: Executor,
  memberId: string,
): Promise<TimeEntry | null> {
  const [row] = await executor
    .select()
    .from(timeEntries)
    .where(
      and(eq(timeEntries.memberId, memberId), isNull(timeEntries.endTime)),
    );
  return row ? toEntry(row) : null;
}

/** Entries in a date range: the viewer's own, or anyone's for administrators. */
export async function listTime(
  orgId: string,
  viewer: Viewer,
  query: {
    from: string;
    to: string;
    memberId?: string;
    month?: string;
    today?: string;
  },
): Promise<TimeReport> {
  if (!isValidISODate(query.from) || !isValidISODate(query.to))
    throw new RequestError(400, "Choose valid dates.");
  const memberId = viewer.isAdmin ? query.memberId : viewer.teamMemberId;
  if (!viewer.isAdmin && query.memberId && query.memberId !== memberId)
    throw new RequestError(403, "Team members may only see their own time.");
  const rows = await db
    .select()
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.organizationId, orgId),
        gte(
          timeEntries.date,
          query.month ? `${query.month.slice(0, 4)}-01-01` : query.from,
        ),
        lte(
          timeEntries.date,
          query.month ? `${query.month.slice(0, 4)}-12-31` : query.to,
        ),
        memberId ? eq(timeEntries.memberId, memberId) : undefined,
      ),
    )
    .orderBy(
      asc(timeEntries.date),
      asc(timeEntries.startTime),
      asc(timeEntries.id),
    );
  const entries = rows.map(toEntry);
  const report: TimeReport = {
    entries,
    running: await runningEntry(db, viewer.teamMemberId),
  };
  if (query.month && query.today) {
    if (!isValidISODate(query.today) || !isValidISODate(`${query.month}-01`))
      throw new RequestError(400, "Choose valid dates.");
    report.todayWorked = (
      await entriesOn(db, viewer.teamMemberId, query.today)
    ).reduce((total, entry) => total + entryMinutes(entry), 0);
    const state = await loadState(orgId);
    report.balances = {};
    report.targets = {};
    for (const member of state.team) {
      if (memberId && member.id !== memberId) continue;
      report.balances[member.id] = balancesFor(
        member,
        state,
        entries,
        query.month,
        query.today,
      );
      const targets: Record<string, number | null> = {};
      for (
        let date: string = `${query.month}-01`;
        date.startsWith(query.month);
        date = addDaysISO(date, 1)
      )
        targets[date] = targetMinutes(member, state.absences, date);
      targets[query.today] = targetMinutes(member, state.absences, query.today);
      report.targets[member.id] = targets;
    }
  }
  if (query.month)
    report.entries = entries.filter((entry) =>
      entry.date.startsWith(query.month ?? ""),
    );
  return report;
}

export async function createEntry(
  orgId: string,
  viewer: Viewer,
  entry: TimeEntry,
): Promise<TimeEntry> {
  const name = await authorize(orgId, viewer, entry.memberId);
  if (entry.endTime === null)
    throw new RequestError(400, "Use the timer to track open-ended time.");
  validate(entry);
  await db.transaction(async (tx) => {
    // Entry IDs come from the client and are unique across organizations.
    const [taken] = await tx
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(eq(timeEntries.id, entry.id));
    if (taken)
      throw new RequestError(409, "This time entry ID is already in use.");
    await assertBooking(tx, orgId, entry);
    await assertNoOverlap(tx, entry);
    await tx.insert(timeEntries).values({ ...entry, organizationId: orgId });
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "time_entry.created",
        entityType: "time_entry",
        entityId: entry.id,
        summary: `Added ${label(entry, name)}`,
        changes: { after: entry },
      },
    ]);
  });
  await reconcileWorklog(orgId, entry.id);
  return entry;
}

export async function updateEntry(
  orgId: string,
  viewer: Viewer,
  id: string,
  patch: TimeEntry,
): Promise<TimeEntry> {
  const existing = await findEntry(orgId, id);
  await authorize(orgId, viewer, existing.memberId);
  const name = await authorize(orgId, viewer, patch.memberId);
  const next = { ...patch, id };
  // Only a running entry may stay open; the timer stops it.
  if (next.endTime === null && existing.endTime !== null)
    throw new RequestError(400, "Enter an end time.");
  validate(next);
  await db.transaction(async (tx) => {
    await assertBooking(tx, orgId, next, existing);
    await assertNoOverlap(tx, next, id);
    await tx
      .update(timeEntries)
      .set({
        memberId: next.memberId,
        date: next.date,
        startTime: next.startTime,
        endTime: next.endTime,
        comment: next.comment,
        projectId: next.projectId,
        taskId: next.taskId,
        updatedAt: new Date(),
      })
      .where(eq(timeEntries.id, id));
    const changes = Object.fromEntries(
      (
        [
          "memberId",
          "date",
          "startTime",
          "endTime",
          "comment",
          "projectId",
          "taskId",
        ] as const
      )
        .filter((field) => existing[field] !== next[field])
        .map((field) => [field, { from: existing[field], to: next[field] }]),
    );
    if (Object.keys(changes).length)
      await recordAudit(tx, orgId, actorOf(viewer), [
        {
          action: "time_entry.updated",
          entityType: "time_entry",
          entityId: id,
          summary: `Changed ${label(next, name)}`,
          changes,
        },
      ]);
  });
  await reconcileWorklog(orgId, id);
  return next;
}

export async function deleteEntry(
  orgId: string,
  viewer: Viewer,
  id: string,
): Promise<void> {
  const existing = await findEntry(orgId, id);
  const name = await authorize(orgId, viewer, existing.memberId);
  const [logged] = await db
    .select({
      issueKey: timeEntries.worklogIssueKey,
      worklogId: timeEntries.worklogId,
    })
    .from(timeEntries)
    .where(eq(timeEntries.id, id));
  await db.transaction(async (tx) => {
    await tx.delete(timeEntries).where(eq(timeEntries.id, id));
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "time_entry.deleted",
        entityType: "time_entry",
        entityId: id,
        summary: `Removed ${label(existing, name)}`,
        changes: { before: existing },
      },
    ]);
  });
  await removeWorklog(
    orgId,
    logged?.issueKey ?? null,
    logged?.worklogId ?? null,
  );
}

/** Starts the viewer's timer at their local date and time. */
export async function startTimer(
  orgId: string,
  viewer: Viewer,
  input: {
    date: string;
    time: string;
    comment?: string;
    projectId?: string | null;
    taskId?: string | null;
  },
): Promise<TimeEntry> {
  const entry: TimeEntry = {
    id: `time-${crypto.randomUUID()}`,
    memberId: viewer.teamMemberId,
    date: input.date,
    startTime: input.time,
    endTime: null,
    comment: input.comment?.trim() ?? "",
    projectId: input.projectId ?? null,
    taskId: input.taskId ?? null,
  };
  validate(entry);
  const name = await authorize(orgId, viewer, viewer.teamMemberId);
  await db.transaction(async (tx) => {
    if (await runningEntry(tx, viewer.teamMemberId))
      throw new RequestError(409, "Your timer is already running.");
    await assertBooking(tx, orgId, entry);
    await assertNoOverlap(tx, entry);
    await tx.insert(timeEntries).values({ ...entry, organizationId: orgId });
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "time_entry.started",
        entityType: "time_entry",
        entityId: entry.id,
        summary: `Started the timer for ${name} on ${entry.date} at ${entry.startTime}`,
        changes: null,
      },
    ]);
  });
  return entry;
}

/**
 * Stops the viewer's timer. A timer that ran past midnight ends at 24:00 and,
 * when stopped the next day, continues in a second entry from 00:00. Stopping
 * within the starting minute discards the entry.
 */
export async function stopTimer(
  orgId: string,
  viewer: Viewer,
  input: { date: string; time: string },
): Promise<{ entries: TimeEntry[]; notice: string | null }> {
  if (!isValidISODate(input.date) || !isValidTime(input.time))
    throw new RequestError(400, "Invalid stop time.");
  const actor: Actor = actorOf(viewer);
  const name = await authorize(orgId, viewer, viewer.teamMemberId);
  const stopped = await db.transaction(async (tx) => {
    const running = await runningEntry(tx, viewer.teamMemberId);
    if (!running) throw new RequestError(409, "Your timer is not running.");
    if (
      input.date < running.date ||
      (input.date === running.date && input.time < running.startTime)
    )
      throw new RequestError(400, "The timer cannot stop before it started.");

    if (input.date === running.date && input.time === running.startTime) {
      await tx.delete(timeEntries).where(eq(timeEntries.id, running.id));
      await recordAudit(tx, orgId, actor, [
        {
          action: "time_entry.discarded",
          entityType: "time_entry",
          entityId: running.id,
          summary: `Discarded a timer for ${name} shorter than a minute`,
          changes: null,
        },
      ]);
      return {
        entries: [],
        notice: "Less than a minute was tracked, so nothing was saved.",
      };
    }

    const sameDay = input.date === running.date;
    const stopped = { ...running, endTime: sameDay ? input.time : "24:00" };
    await tx
      .update(timeEntries)
      .set({ endTime: stopped.endTime, updatedAt: new Date() })
      .where(eq(timeEntries.id, running.id));
    const saved: TimeEntry[] = [stopped];
    let notice: string | null = null;
    if (!sameDay) {
      if (input.date === addDaysISO(running.date, 1) && input.time > "00:00") {
        const continued: TimeEntry = {
          id: `time-${crypto.randomUUID()}`,
          memberId: running.memberId,
          date: input.date,
          startTime: "00:00",
          endTime: input.time,
          comment: running.comment,
          projectId: running.projectId,
          taskId: running.taskId,
        };
        await assertNoOverlap(tx, continued);
        await tx
          .insert(timeEntries)
          .values({ ...continued, organizationId: orgId });
        saved.push(continued);
      } else
        notice = `The timer ran since ${running.date}; it was stopped at midnight that day. Please check the entry.`;
    }
    await recordAudit(tx, orgId, actor, [
      {
        action: "time_entry.stopped",
        entityType: "time_entry",
        entityId: running.id,
        summary: `Stopped the timer for ${name}: ${saved
          .map((entry) => `${entry.date} ${entry.startTime}–${entry.endTime}`)
          .join(", ")}`,
        changes: { after: saved },
      },
    ]);
    return { entries: saved, notice };
  });
  for (const entry of stopped.entries) await reconcileWorklog(orgId, entry.id);
  return stopped;
}
