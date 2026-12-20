import { and, count, eq, gte, lte, ne, sql } from "drizzle-orm";
import type {
  HolidayCalendarInput,
  HolidayYearInput,
} from "../../../../shared/api/holidays";
import { HOLIDAY_LIMITS, holidayYearError } from "../../../../shared/holidays";
import type {
  HolidaySource,
  MaintenanceState,
  Viewer,
} from "../../../../shared/types";
import type { AuditInput } from "../../../audit-diff";
import { fieldChanges } from "../../../audit-diff";
import { actorOf, recordAudit } from "../../../db/audit";
import { db, type Executor } from "../../../db/connection";
import { loadState } from "../../../db/repository";
import { bumpRevision } from "../../../db/revision";
import {
  holidayCalendars,
  organizations,
  publicHolidays,
  teamMembers,
} from "../../../db/schema";
import { RequestError } from "../../utils/errors";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function findCalendar(executor: Executor, orgId: string, id: string) {
  const [row] = await executor
    .select()
    .from(holidayCalendars)
    .where(
      and(
        eq(holidayCalendars.id, id),
        eq(holidayCalendars.organizationId, orgId),
      ),
    );
  if (!row) throw new RequestError(404, "Public holiday calendar not found.");
  return row;
}

function cleanName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed)
    throw new RequestError(400, "Give the public holiday calendar a name.");
  return trimmed;
}

function sourceColumns(source: HolidaySource | null) {
  return {
    provider: source?.provider ?? null,
    country: source?.country ?? null,
    region: source?.region || null,
  };
}

async function assertNameFree(
  tx: Transaction,
  orgId: string,
  name: string,
  exceptId?: string,
) {
  const [taken] = await tx
    .select({ id: holidayCalendars.id })
    .from(holidayCalendars)
    .where(
      and(
        eq(holidayCalendars.organizationId, orgId),
        sql`lower(${holidayCalendars.name}) = lower(${name})`,
        ...(exceptId ? [ne(holidayCalendars.id, exceptId)] : []),
      ),
    );
  if (taken)
    throw new RequestError(
      409,
      `There is already a public holiday calendar named “${name}”.`,
    );
}

/** Serializes calendar changes of one organization, like plan saves. */
async function lockOrganization(tx: Transaction, orgId: string) {
  await tx
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .for("update");
}

/**
 * Gives exactly `memberIds` this calendar, moving them from other regions and
 * taking it from everyone else. Returns the audit entries; nothing when
 * `memberIds` is left out.
 */
async function assignMembers(
  tx: Transaction,
  orgId: string,
  calendarId: string,
  memberIds: string[] | undefined,
): Promise<AuditInput[]> {
  if (!memberIds) return [];
  const roster = await tx
    .select({
      id: teamMembers.id,
      name: teamMembers.name,
      holidayCalendarId: teamMembers.holidayCalendarId,
    })
    .from(teamMembers)
    .where(eq(teamMembers.organizationId, orgId));
  const selected = new Set(memberIds);
  const known = new Set(roster.map((member) => member.id));
  const unknown = memberIds.find((id) => !known.has(id));
  if (unknown)
    throw new RequestError(400, `“${unknown}” isn't on the team roster.`);
  const events: AuditInput[] = [];
  for (const member of roster) {
    const next = selected.has(member.id)
      ? calendarId
      : member.holidayCalendarId === calendarId
        ? null
        : member.holidayCalendarId;
    if (next === member.holidayCalendarId) continue;
    await tx
      .update(teamMembers)
      .set({ holidayCalendarId: next })
      .where(eq(teamMembers.id, member.id));
    events.push({
      action: "member.updated",
      entityType: "member",
      entityId: member.id,
      summary: `Changed team member “${member.name}”`,
      changes: {
        holidayCalendarId: { from: member.holidayCalendarId, to: next },
      },
    });
  }
  return events;
}

const describeSource = (source: HolidaySource | null) =>
  source
    ? [source.provider, source.country, source.region].filter(Boolean).join(" ")
    : null;

export async function createCalendar(
  orgId: string,
  viewer: Viewer,
  input: HolidayCalendarInput,
): Promise<{ calendarId: string; state: MaintenanceState }> {
  const name = cleanName(input.name);
  const id = `holidays-${crypto.randomUUID()}`;
  await db.transaction(async (tx) => {
    await lockOrganization(tx, orgId);
    const [{ total } = { total: 0 }] = await tx
      .select({ total: count() })
      .from(holidayCalendars)
      .where(eq(holidayCalendars.organizationId, orgId));
    if (total >= HOLIDAY_LIMITS.calendars)
      throw new RequestError(
        409,
        `An organization can have at most ${HOLIDAY_LIMITS.calendars} public holiday calendars.`,
      );
    await assertNameFree(tx, orgId, name);
    await tx.insert(holidayCalendars).values({
      id,
      organizationId: orgId,
      name,
      ...sourceColumns(input.source),
    });
    const moved = await assignMembers(tx, orgId, id, input.memberIds);
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "holidays.created",
        entityType: "holiday_calendar",
        entityId: id,
        summary: `Added the public holiday calendar “${name}”`,
        changes: { after: { name, source: describeSource(input.source) } },
      },
      ...moved,
    ]);
    await bumpRevision(tx, orgId);
  });
  return { calendarId: id, state: await loadState(orgId) };
}

export async function updateCalendar(
  orgId: string,
  viewer: Viewer,
  calendarId: string,
  input: HolidayCalendarInput,
): Promise<MaintenanceState> {
  const name = cleanName(input.name);
  await db.transaction(async (tx) => {
    await lockOrganization(tx, orgId);
    const row = await findCalendar(tx, orgId, calendarId);
    await assertNameFree(tx, orgId, name, calendarId);
    const before = {
      name: row.name,
      source: describeSource(
        row.provider && row.country
          ? { provider: row.provider, country: row.country, region: row.region }
          : null,
      ),
    };
    const after = { name, source: describeSource(input.source) };
    const changes = fieldChanges(before, after, ["name", "source"]);
    const events: AuditInput[] = [];
    if (Object.keys(changes).length) {
      await tx
        .update(holidayCalendars)
        .set({ name, ...sourceColumns(input.source) })
        .where(eq(holidayCalendars.id, calendarId));
      events.push({
        action: "holidays.updated",
        entityType: "holiday_calendar",
        entityId: calendarId,
        summary: `Changed the public holiday calendar “${name}”`,
        changes,
      });
    }
    events.push(
      ...(await assignMembers(tx, orgId, calendarId, input.memberIds)),
    );
    if (!events.length) return;
    await recordAudit(tx, orgId, actorOf(viewer), events);
    await bumpRevision(tx, orgId);
  });
  return loadState(orgId);
}

/** Members who used the calendar are left without public holidays. */
export async function deleteCalendar(
  orgId: string,
  viewer: Viewer,
  calendarId: string,
): Promise<MaintenanceState> {
  await db.transaction(async (tx) => {
    await lockOrganization(tx, orgId);
    const row = await findCalendar(tx, orgId, calendarId);
    const users = await tx
      .select({ name: teamMembers.name })
      .from(teamMembers)
      .where(eq(teamMembers.holidayCalendarId, calendarId))
      .orderBy(teamMembers.name);
    await tx
      .delete(holidayCalendars)
      .where(eq(holidayCalendars.id, calendarId));
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "holidays.deleted",
        entityType: "holiday_calendar",
        entityId: calendarId,
        summary: `Removed the public holiday calendar “${row.name}”`,
        changes: {
          before: {
            name: row.name,
            members: users.map((member) => member.name),
          },
        },
      },
    ]);
    await bumpRevision(tx, orgId);
  });
  return loadState(orgId);
}

/** Replaces one year's holidays of a calendar. */
export async function saveYear(
  orgId: string,
  viewer: Viewer,
  calendarId: string,
  yearText: string,
  input: HolidayYearInput,
): Promise<MaintenanceState> {
  const year = /^\d{4}$/.test(yearText) ? Number(yearText) : Number.NaN;
  const holidays = input.holidays
    .map((holiday) => ({ ...holiday, name: holiday.name.trim() }))
    .sort((left, right) => left.date.localeCompare(right.date));
  const error = holidayYearError(year, holidays);
  if (error) throw new RequestError(400, error);
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  await db.transaction(async (tx) => {
    await lockOrganization(tx, orgId);
    const row = await findCalendar(tx, orgId, calendarId);
    const inYear = and(
      eq(publicHolidays.calendarId, calendarId),
      gte(publicHolidays.date, from),
      lte(publicHolidays.date, to),
    );
    const before = await tx
      .select({
        date: publicHolidays.date,
        name: publicHolidays.name,
        custom: publicHolidays.custom,
      })
      .from(publicHolidays)
      .where(inYear)
      .orderBy(publicHolidays.date);
    if (JSON.stringify(before) === JSON.stringify(holidays)) return;
    const [{ total } = { total: 0 }] = await tx
      .select({ total: count() })
      .from(publicHolidays)
      .where(eq(publicHolidays.calendarId, calendarId));
    if (total - before.length + holidays.length > HOLIDAY_LIMITS.perCalendar)
      throw new RequestError(
        409,
        `A calendar can hold at most ${HOLIDAY_LIMITS.perCalendar} public holidays; remove old years first.`,
      );
    await tx.delete(publicHolidays).where(inYear);
    if (holidays.length)
      await tx
        .insert(publicHolidays)
        .values(holidays.map((holiday) => ({ ...holiday, calendarId })));
    const label = (list: typeof holidays) =>
      list.map((holiday) => `${holiday.date} ${holiday.name}`);
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "holidays.year_updated",
        entityType: "holiday_calendar",
        entityId: calendarId,
        summary: `Changed the ${year} public holidays of “${row.name}”`,
        changes: { holidays: { from: label(before), to: label(holidays) } },
      },
    ]);
    await bumpRevision(tx, orgId);
  });
  return loadState(orgId);
}
