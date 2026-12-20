import { and, asc, eq, gte, isNotNull, lte } from "drizzle-orm";
import type {
  WorkHoursReportResponse,
  WorkReportQuery,
} from "../../../../shared/api/time";
import {
  addDaysISO,
  daysBetweenISO,
  getMondayISO,
  isValidISODate,
} from "../../../../shared/dates";
import { withPublicHolidays } from "../../../../shared/holidays";
import type { Viewer } from "../../../../shared/types";
import {
  type BookingNames,
  MAX_REPORT_DAYS,
  memberWorkReport,
  type WorkHoursReport,
} from "../../../../shared/work-hours";
import { db } from "../../../db/connection";
import { loadState } from "../../../db/repository";
import {
  organizations,
  projects,
  projectTasks,
  timeEntries,
} from "../../../db/schema";
import { fileHeaders } from "../../../files";
import { renderWorkReport } from "../../../reports/work-hours";
import { RequestError } from "../../utils/errors";
import { listedMemberId } from "../../utils/permissions";
import { toEntry } from "./service";

async function bookingNames(orgId: string): Promise<BookingNames> {
  const projectRows = await db
    .select({ id: projects.id, name: projects.name, client: projects.client })
    .from(projects)
    .where(eq(projects.organizationId, orgId));
  const taskRows = await db
    .select({
      id: projectTasks.id,
      name: projectTasks.name,
      issueUrl: projectTasks.issueUrl,
    })
    .from(projectTasks)
    .where(eq(projectTasks.organizationId, orgId));
  return {
    projects: new Map(
      projectRows.map((row) => [
        row.id,
        { name: row.name, client: row.client },
      ]),
    ),
    tasks: new Map(
      taskRows.map((row) => [row.id, { name: row.name, issue: row.issueUrl }]),
    ),
  };
}

/** The report's data: the viewer's own, or anyone's for administrators. */
async function buildWorkHoursReport(
  orgId: string,
  viewer: Viewer,
  query: WorkReportQuery,
): Promise<WorkHoursReport> {
  const memberId = listedMemberId(
    viewer,
    query.memberId,
    "Team members may only see their own time.",
  );
  if (
    !isValidISODate(query.from) ||
    !isValidISODate(query.to) ||
    (query.today !== undefined && !isValidISODate(query.today))
  )
    throw new RequestError(400, "Choose valid dates.");
  if (query.from > query.to)
    throw new RequestError(
      400,
      "The start date must not be after the end date.",
    );
  if (daysBetweenISO(query.from, query.to) >= MAX_REPORT_DAYS)
    throw new RequestError(400, "Reports cover at most a year.");
  const state = withPublicHolidays(await loadState(orgId));
  if (memberId && !state.team.some((member) => member.id === memberId))
    throw new RequestError(404, "Team member not found.");
  // The day before the period measures the rest before its first day, and
  // whole weeks are checked against the weekly maximum.
  // ISO dates sort as text, so the earlier one comes first.
  const [since = query.from] = [
    addDaysISO(query.from, -1),
    getMondayISO(query.from),
  ].sort();
  const rows = await db
    .select()
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.organizationId, orgId),
        gte(timeEntries.date, since),
        lte(timeEntries.date, addDaysISO(getMondayISO(query.to), 6)),
        isNotNull(timeEntries.endTime),
        memberId ? eq(timeEntries.memberId, memberId) : undefined,
      ),
    )
    .orderBy(asc(timeEntries.date), asc(timeEntries.startTime));
  const entries = rows.map(toEntry);
  const [organization] = await db
    .select({ name: organizations.name, slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  const names = await bookingNames(orgId);
  const rules = query.rules ?? "ch-arg";
  // Everyone active, and anyone else who recorded time in the period.
  const included = state.team.filter((member) =>
    memberId
      ? member.id === memberId
      : member.active ||
        entries.some(
          (entry) =>
            entry.memberId === member.id &&
            entry.date >= query.from &&
            entry.date <= query.to,
        ),
  );
  return {
    organization: organization?.name ?? "",
    organizationId: organization?.slug ?? orgId,
    from: query.from,
    to: query.to,
    rules,
    generatedAt: new Date().toISOString(),
    members: included.map((member) =>
      memberWorkReport(
        {
          id: member.id,
          name: member.name,
          email: member.email,
          schedule: member.schedule,
          weeklyHours: member.weeklyHours,
        },
        state.absences,
        entries,
        query.from,
        query.to,
        rules,
        names,
        query.today,
      ),
    ),
  };
}

/** `GET /time/report`: JSON for the charts, or a file to download. */
export async function workHoursReport(
  orgId: string,
  viewer: Viewer,
  query: WorkReportQuery,
): Promise<WorkHoursReportResponse | Response> {
  const report = await buildWorkHoursReport(orgId, viewer, query);
  if (query.format === "json") return report;
  const rendered = renderWorkReport(report, query.format);
  return new Response(rendered.body, {
    headers: fileHeaders(rendered.type, "private, no-store", {
      disposition: `attachment; filename="${rendered.fileName}"`,
    }),
  });
}
