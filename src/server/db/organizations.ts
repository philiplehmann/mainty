import {
  and,
  eq,
  inArray,
  isNull,
  like,
  ne,
  notExists,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { weeklySchedule } from "../../shared/availability";
import { DEFAULT_CURRENCIES, DEFAULT_CURRENCY } from "../../shared/currency";
import {
  type Feature,
  memberFeatures,
  normalizeFeatures,
  normalizeOverrides,
  viewerFeatures,
} from "../../shared/features";
import { SLUG_MAX_LENGTH, slugify } from "../../shared/slug";
import type { Actor, OrganizationSummary, OrgRole } from "../../shared/types";
import { releaseOrganizationFiles, removeObjects } from "../files";
import { recordAudit } from "./audit";
import { db, type Executor } from "./connection";
import {
  absences,
  calendarFeeds,
  expenses,
  integrations,
  organizationFinance,
  organizations,
  projects,
  projectTasks,
  taskGroups,
  tasks,
  teamMembers,
  teams,
  timeEntries,
  workRules,
} from "./schema";

interface SignedInUser {
  id: string;
  name: string;
  email: string;
}

export interface Membership extends OrganizationSummary {
  organizationName: string;
  rolesFromGroups: boolean;
  /** Expense currencies from the finance settings, or the defaults. */
  currency: string;
  currencies: string[];
  /** The organization's default features. */
  organizationFeatures: Feature[];
  /** What the viewer can use; see `viewerFeatures`. */
  features: Feature[];
  /** The viewer's own features, without what other members use. */
  ownFeatures: Feature[];
}

async function bumpRevision(executor: Executor, orgId: string): Promise<void> {
  await executor
    .update(organizations)
    .set({ revision: sql`${organizations.revision} + 1` })
    .where(eq(organizations.id, orgId));
}

/** Organizations where the user has an active roster entry. */
export async function listOrganizationsForUser(
  userId: string,
): Promise<OrganizationSummary[]> {
  return db
    .select({
      id: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
      logoFileId: organizations.logoFileId,
      role: teamMembers.role,
      teamMemberId: teamMembers.id,
    })
    .from(teamMembers)
    .innerJoin(organizations, eq(organizations.id, teamMembers.organizationId))
    .where(and(eq(teamMembers.userId, userId), eq(teamMembers.active, true)))
    .orderBy(organizations.name, organizations.id);
}

/** The user's active membership in the organization with this slug, if any. */
export async function findMembership(
  userId: string,
  slug: string,
): Promise<Membership | null> {
  const [row] = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
      organizationName: organizations.name,
      logoFileId: organizations.logoFileId,
      role: teamMembers.role,
      teamMemberId: teamMembers.id,
      rolesFromGroups: sql<boolean>`${organizations.oidcOwnerGroup} IS NOT NULL`,
      currency: organizationFinance.currency,
      currencies: organizationFinance.currencies,
      organizationFeatures: organizations.features,
      enabledFeatures: teamMembers.enabledFeatures,
      disabledFeatures: teamMembers.disabledFeatures,
    })
    .from(teamMembers)
    .innerJoin(organizations, eq(organizations.id, teamMembers.organizationId))
    .leftJoin(
      organizationFinance,
      eq(organizationFinance.organizationId, organizations.id),
    )
    .where(
      and(
        eq(teamMembers.userId, userId),
        eq(organizations.slug, slug),
        eq(teamMembers.active, true),
      ),
    );
  if (!row) return null;
  const { enabledFeatures, disabledFeatures, ...membership } = row;
  const isAdmin = row.role !== "member";
  const organizationFeatures = normalizeFeatures(row.organizationFeatures);
  // Administrators review everyone's records, so they need what others use.
  const others = isAdmin
    ? (
        await db
          .select({
            enabled: teamMembers.enabledFeatures,
            disabled: teamMembers.disabledFeatures,
          })
          .from(teamMembers)
          .where(
            and(
              eq(teamMembers.organizationId, row.id),
              eq(teamMembers.active, true),
              ne(teamMembers.id, row.teamMemberId),
            ),
          )
      ).map(normalizeOverrides)
    : [];
  const own = normalizeOverrides({
    enabled: enabledFeatures,
    disabled: disabledFeatures,
  });
  return {
    ...membership,
    currency: row.currency ?? DEFAULT_CURRENCY,
    currencies: row.currencies ?? [...DEFAULT_CURRENCIES],
    organizationFeatures,
    features: viewerFeatures(isAdmin, organizationFeatures, own, others),
    ownFeatures: memberFeatures(organizationFeatures, own),
  };
}

/** The organization a roster entry belongs to, with its current plan revision. */
export async function findMemberOrganization(
  memberId: string,
): Promise<{ organizationId: string; revision: number } | null> {
  const [row] = await db
    .select({
      organizationId: teamMembers.organizationId,
      revision: organizations.revision,
    })
    .from(teamMembers)
    .innerJoin(organizations, eq(organizations.id, teamMembers.organizationId))
    .where(eq(teamMembers.id, memberId));
  return row ?? null;
}

function rosterName(user: SignedInUser): string {
  const name = user.name.trim().slice(0, 80).trim();
  return name || user.email.split("@")[0] || "Owner";
}

/** Bun SQL reports the SQLSTATE as `errno`; Drizzle wraps it in `cause`. */
export function isUniqueViolation(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause)
    if ((cause as { errno?: unknown }).errno === "23505") return true;
  return false;
}

/** The name's slug, or the first free `<slug>-2`, `<slug>-3`, … variant. */
async function freeSlug(executor: Executor, name: string): Promise<string> {
  const base = slugify(name)
    .slice(0, SLUG_MAX_LENGTH - 4)
    .replace(/-+$/, "");
  const taken = new Set(
    (
      await executor
        .select({ slug: organizations.slug })
        .from(organizations)
        .where(like(organizations.slug, `${base}%`))
    ).map((row) => row.slug),
  );
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix++)
    if (!taken.has(`${base}-${suffix}`)) return `${base}-${suffix}`;
}

/** Creates an organization with the signed-in user as its linked owner. */
export async function createOrganization(
  name: string,
  user: SignedInUser,
): Promise<OrganizationSummary> {
  // A concurrent create may claim the same slug; pick again once if so.
  try {
    return await insertOrganization(name, user);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return insertOrganization(name, user);
  }
}

async function insertOrganization(
  name: string,
  user: SignedInUser,
): Promise<OrganizationSummary> {
  const orgId = `org-${crypto.randomUUID()}`;
  const memberId = `member-${crypto.randomUUID()}`;
  const slug = await freeSlug(db, name);
  await db.transaction(async (tx) => {
    await tx.insert(organizations).values({ id: orgId, name, slug });
    await tx.insert(teamMembers).values({
      id: memberId,
      organizationId: orgId,
      name: rosterName(user),
      email: user.email.trim().toLowerCase(),
      userId: user.id,
      role: "owner",
      active: true,
      sortOrder: 0,
    });
    await tx.insert(workRules).values(
      weeklySchedule().rules.map((rule, sortOrder) => ({
        ...rule,
        memberId,
        sortOrder,
      })),
    );
    await recordAudit(tx, orgId, { userId: user.id, name: user.name }, [
      {
        action: "organization.created",
        entityType: "organization",
        entityId: orgId,
        summary: `Created the organization “${name}”`,
        changes: null,
      },
    ]);
  });
  return {
    id: orgId,
    name,
    slug,
    logoFileId: null,
    role: "owner",
    teamMemberId: memberId,
  };
}

export async function renameOrganization(
  orgId: string,
  actor: Actor,
  name: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [previous] = await tx
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .for("update");
    if (!previous || previous.name === name) return;
    await tx
      .update(organizations)
      .set({ name })
      .where(eq(organizations.id, orgId));
    await recordAudit(tx, orgId, actor, [
      {
        action: "organization.renamed",
        entityType: "organization",
        entityId: orgId,
        summary: `Renamed the organization to “${name}”`,
        changes: { name: { from: previous.name, to: name } },
      },
    ]);
  });
}

/**
 * Gives the organization a new URL slug (already validated by the caller).
 * Returns false if another organization uses it.
 */
export async function changeOrganizationSlug(
  orgId: string,
  actor: Actor,
  slug: string,
): Promise<boolean> {
  try {
    await db.transaction(async (tx) => {
      const [previous] = await tx
        .select({ slug: organizations.slug })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .for("update");
      if (!previous || previous.slug === slug) return;
      await tx
        .update(organizations)
        .set({ slug })
        .where(eq(organizations.id, orgId));
      await recordAudit(tx, orgId, actor, [
        {
          action: "organization.slug_changed",
          entityType: "organization",
          entityId: orgId,
          summary: `Changed the organization's web address to “${slug}”`,
          changes: { slug: { from: previous.slug, to: slug } },
        },
      ]);
    });
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

/**
 * Deletes the organization and everything in it. Tasks go before groups (grouped
 * tasks restrict group deletion); rosters, schedules, occurrences and calendar
 * feeds follow their parents by cascade.
 */
export async function deleteOrganization(orgId: string): Promise<void> {
  const keys = await db.transaction(async (tx) => {
    // New file records reference the organization, so uploads that finish
    // meanwhile wait for this lock and then fail, removing their objects.
    await tx
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .for("update");
    await tx.delete(tasks).where(eq(tasks.organizationId, orgId));
    await tx.delete(taskGroups).where(eq(taskGroups.organizationId, orgId));
    await tx.delete(teams).where(eq(teams.organizationId, orgId));
    await tx.delete(absences).where(eq(absences.organizationId, orgId));
    await tx.delete(timeEntries).where(eq(timeEntries.organizationId, orgId));
    await tx.delete(projectTasks).where(eq(projectTasks.organizationId, orgId));
    await tx.delete(integrations).where(eq(integrations.organizationId, orgId));
    await tx.delete(projects).where(eq(projects.organizationId, orgId));
    await tx.delete(expenses).where(eq(expenses.organizationId, orgId));
    await tx.delete(teamMembers).where(eq(teamMembers.organizationId, orgId));
    const fileKeys = await releaseOrganizationFiles(tx, orgId);
    await tx.delete(organizations).where(eq(organizations.id, orgId));
    return fileKeys;
  });
  // The objects are removed once the records are gone.
  await removeObjects(keys);
}

/** Switches a non-owner between admin and member. Returns false if nothing changed. */
export async function setMemberRole(
  orgId: string,
  actor: Actor,
  memberId: string,
  role: Exclude<OrgRole, "owner">,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [previous] = await tx
      .select({ role: teamMembers.role, name: teamMembers.name })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.organizationId, orgId),
          eq(teamMembers.id, memberId),
        ),
      );
    const updated = await tx
      .update(teamMembers)
      .set({ role })
      .where(
        and(
          eq(teamMembers.organizationId, orgId),
          eq(teamMembers.id, memberId),
          ne(teamMembers.role, "owner"),
        ),
      )
      .returning({ id: teamMembers.id });
    if (!updated.length) return false;
    if (previous && previous.role !== role)
      await recordAudit(tx, orgId, actor, [
        {
          action: "member.role_changed",
          entityType: "member",
          entityId: memberId,
          summary: `Made ${previous.name} ${role === "admin" ? "an administrator" : "a team member"}`,
          changes: { role: { from: previous.role, to: role } },
        },
      ]);
    await bumpRevision(tx, orgId);
    return true;
  });
}

/**
 * Hands ownership to another active, account-linked member. The previous owner
 * (or owners, if groups granted ownership before) stay on as admins.
 */
export async function transferOwnership(
  orgId: string,
  actor: Actor,
  toMemberId: string,
): Promise<string | null> {
  return db.transaction(async (tx) => {
    await tx
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .for("update");
    const [target] = await tx
      .select()
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.organizationId, orgId),
          eq(teamMembers.id, toMemberId),
        ),
      );
    if (!target) return "Team member not found.";
    if (target.role === "owner")
      return "This person already owns the organization.";
    if (!target.active || !target.userId)
      return "Ownership can only go to an active member who has signed in.";
    await tx
      .update(teamMembers)
      .set({ role: "admin" })
      .where(
        and(
          eq(teamMembers.organizationId, orgId),
          eq(teamMembers.role, "owner"),
        ),
      );
    await tx
      .update(teamMembers)
      .set({ role: "owner" })
      .where(eq(teamMembers.id, target.id));
    await recordAudit(tx, orgId, actor, [
      {
        action: "organization.ownership_transferred",
        entityType: "member",
        entityId: target.id,
        summary: `Transferred ownership to ${target.name}`,
        changes: { role: { from: target.role, to: "owner" } },
      },
    ]);
    await bumpRevision(tx, orgId);
    return null;
  });
}

/**
 * Links unlinked roster entries whose email matches the user's verified email, in
 * every organization where the user is not already linked.
 */
export async function linkRosterEntries(
  userId: string,
  email: string,
): Promise<void> {
  const linked = alias(teamMembers, "linked");
  const rows = await db
    .update(teamMembers)
    .set({ userId })
    .where(
      and(
        isNull(teamMembers.userId),
        sql`lower(${teamMembers.email}) = ${email.trim().toLowerCase()}`,
        notExists(
          db
            .select({ id: linked.id })
            .from(linked)
            .where(
              and(
                eq(linked.organizationId, teamMembers.organizationId),
                eq(linked.userId, userId),
              ),
            ),
        ),
      ),
    )
    .returning({
      organizationId: teamMembers.organizationId,
      id: teamMembers.id,
      name: teamMembers.name,
    });
  // A feed URL issued while the entry belonged to someone else must not carry over.
  if (rows.length)
    await db.delete(calendarFeeds).where(
      inArray(
        calendarFeeds.memberId,
        rows.map((row) => row.id),
      ),
    );
  for (const row of rows) {
    await recordAudit(db, row.organizationId, { userId, name: row.name }, [
      {
        action: "member.linked",
        entityType: "member",
        entityId: row.id,
        summary: `Linked ${row.name} to their account through a verified sign-in`,
        changes: null,
      },
    ]);
    await bumpRevision(db, row.organizationId);
  }
}
