import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { type RoleMapping, roleForGroups } from "../../shared/role-mapping";
import type { Actor, OrgRole } from "../../shared/types";
import { recordAudit } from "./audit";
import { db, type Executor } from "./connection";
import { organizations, teamMembers, userOidcGroups } from "./schema";

export async function getRoleMapping(
  orgId: string,
): Promise<RoleMapping | null> {
  const [row] = await db
    .select({
      ownerGroup: organizations.oidcOwnerGroup,
      adminGroup: organizations.oidcAdminGroup,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  return row?.ownerGroup
    ? { ownerGroup: row.ownerGroup, adminGroup: row.adminGroup }
    : null;
}

/** The groups reported at the user's latest sign-in; null if none was recorded. */
export async function getUserGroups(userId: string): Promise<string[] | null> {
  const [row] = await db
    .select({ groups: userOidcGroups.groups })
    .from(userOidcGroups)
    .where(eq(userOidcGroups.userId, userId));
  return row?.groups ?? null;
}

const roleNames: Record<OrgRole, string> = {
  owner: "the owner",
  admin: "an administrator",
  member: "a team member",
};

/**
 * Sets each listed roster entry to the role its user's groups map to. Entries
 * without an account are members; inactive entries are at most administrators,
 * since an owner must be active.
 */
async function applyMapping(
  executor: Executor,
  orgId: string,
  actor: Actor,
  mapping: RoleMapping,
  rows: {
    id: string;
    name: string;
    role: OrgRole;
    active: boolean;
    groups: string[] | null;
    linked: boolean;
  }[],
): Promise<boolean> {
  const changes = rows.flatMap((row) => {
    let role = row.linked ? roleForGroups(mapping, row.groups ?? []) : "member";
    if (role === "owner" && !row.active) role = "admin";
    return role === row.role ? [] : [{ ...row, role, previous: row.role }];
  });
  for (const change of changes)
    await executor
      .update(teamMembers)
      .set({ role: change.role })
      .where(eq(teamMembers.id, change.id));
  await recordAudit(
    executor,
    orgId,
    actor,
    changes.map((change) => ({
      action: "member.role_changed",
      entityType: "member",
      entityId: change.id,
      summary: `Made ${change.name} ${roleNames[change.role]} through identity provider groups`,
      changes: { role: { from: change.previous, to: change.role } },
    })),
  );
  if (changes.length)
    await executor
      .update(organizations)
      .set({ revision: sql`${organizations.revision} + 1` })
      .where(eq(organizations.id, orgId));
  return changes.length > 0;
}

/** Sets the user's role in every organization that maps groups to roles. */
async function applyUserGroups(
  executor: Executor,
  user: { id: string },
  groups: string[],
): Promise<void> {
  const rows = await executor
    .select({
      organizationId: teamMembers.organizationId,
      ownerGroup: organizations.oidcOwnerGroup,
      adminGroup: organizations.oidcAdminGroup,
      id: teamMembers.id,
      name: teamMembers.name,
      role: teamMembers.role,
      active: teamMembers.active,
    })
    .from(teamMembers)
    .innerJoin(organizations, eq(organizations.id, teamMembers.organizationId))
    .where(
      and(
        eq(teamMembers.userId, user.id),
        isNotNull(organizations.oidcOwnerGroup),
      ),
    );
  for (const { organizationId, ownerGroup, adminGroup, ...row } of rows)
    if (ownerGroup)
      await applyMapping(
        executor,
        organizationId,
        { userId: user.id, name: row.name },
        { ownerGroup, adminGroup },
        [{ ...row, groups, linked: true }],
      );
}

/**
 * Records the groups the identity provider reported at sign-in, then updates the
 * user's roles in every organization that maps groups to roles.
 */
export async function syncUserGroups(
  user: { id: string },
  groups: string[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(userOidcGroups)
      .values({ userId: user.id, groups })
      .onConflictDoUpdate({
        target: userOidcGroups.userId,
        set: { groups, syncedAt: new Date() },
      });
    await applyUserGroups(tx, user, groups);
  });
}

/**
 * Applies the groups from the user's latest sign-in again, for roster entries
 * linked since (see `linkRosterEntries`). Without recorded groups, the user is a
 * member wherever groups decide roles.
 */
export async function applyStoredGroups(user: { id: string }): Promise<void> {
  const groups = (await getUserGroups(user.id)) ?? [];
  await db.transaction((tx) => applyUserGroups(tx, user, groups));
}

/**
 * Turns the group-to-role mapping on, changes it, or (with null) turns it off.
 * Turning it on or changing it re-applies roles to the whole roster from each
 * person's latest recorded groups; people who haven't signed in since become
 * members until they do. Turning it off keeps everyone's current role.
 */
export async function setRoleMapping(
  orgId: string,
  actor: Actor,
  mapping: RoleMapping | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [previous] = await tx
      .select({
        ownerGroup: organizations.oidcOwnerGroup,
        adminGroup: organizations.oidcAdminGroup,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .for("update");
    if (!previous) return;
    const next = {
      ownerGroup: mapping?.ownerGroup ?? null,
      adminGroup: mapping?.adminGroup ?? null,
    };
    if (
      previous.ownerGroup === next.ownerGroup &&
      previous.adminGroup === next.adminGroup
    )
      return;
    await tx
      .update(organizations)
      .set({ oidcOwnerGroup: next.ownerGroup, oidcAdminGroup: next.adminGroup })
      .where(eq(organizations.id, orgId));
    await recordAudit(tx, orgId, actor, [
      {
        action: "organization.role_mapping_changed",
        entityType: "organization",
        entityId: orgId,
        summary: mapping
          ? "Set roles to follow identity provider groups"
          : "Stopped roles following identity provider groups",
        changes: {
          ownerGroup: { from: previous.ownerGroup, to: next.ownerGroup },
          adminGroup: { from: previous.adminGroup, to: next.adminGroup },
        },
      },
    ]);
    if (!mapping) return;
    const roster = await tx
      .select({
        id: teamMembers.id,
        name: teamMembers.name,
        role: teamMembers.role,
        active: teamMembers.active,
        userId: teamMembers.userId,
      })
      .from(teamMembers)
      .where(eq(teamMembers.organizationId, orgId));
    const userIds = roster.flatMap((row) => (row.userId ? [row.userId] : []));
    const groupRows = userIds.length
      ? await tx
          .select({
            userId: userOidcGroups.userId,
            groups: userOidcGroups.groups,
          })
          .from(userOidcGroups)
          .where(inArray(userOidcGroups.userId, userIds))
      : [];
    const groupsByUser = new Map(
      groupRows.map((row) => [row.userId, row.groups]),
    );
    await applyMapping(
      tx,
      orgId,
      actor,
      mapping,
      roster.map((row) => ({
        ...row,
        linked: row.userId !== null,
        groups: row.userId ? (groupsByUser.get(row.userId) ?? null) : null,
      })),
    );
  });
}
