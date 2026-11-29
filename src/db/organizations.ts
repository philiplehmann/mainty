import { and, eq, isNull, ne, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { weeklySchedule } from "../availability";
import type { OrganizationSummary, OrgRole } from "../types";
import { db } from "./client";
import {
	absences,
	organizations,
	taskGroups,
	tasks,
	teamMembers,
	teams,
	workRules,
} from "./schema";

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

interface SignedInUser {
	id: string;
	name: string;
	email: string;
}

export interface Membership extends OrganizationSummary {
	organizationName: string;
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
			role: teamMembers.role,
			teamMemberId: teamMembers.id,
		})
		.from(teamMembers)
		.innerJoin(organizations, eq(organizations.id, teamMembers.organizationId))
		.where(and(eq(teamMembers.userId, userId), eq(teamMembers.active, true)))
		.orderBy(organizations.name, organizations.id);
}

/** The user's active membership in one organization, if any. */
export async function findMembership(
	userId: string,
	orgId: string,
): Promise<Membership | null> {
	const [row] = await db
		.select({
			id: organizations.id,
			name: organizations.name,
			organizationName: organizations.name,
			role: teamMembers.role,
			teamMemberId: teamMembers.id,
		})
		.from(teamMembers)
		.innerJoin(organizations, eq(organizations.id, teamMembers.organizationId))
		.where(
			and(
				eq(teamMembers.userId, userId),
				eq(teamMembers.organizationId, orgId),
				eq(teamMembers.active, true),
			),
		);
	return row ?? null;
}

/** The organization a roster entry belongs to. */
export async function findMemberOrganization(
	memberId: string,
): Promise<string | null> {
	const [row] = await db
		.select({ organizationId: teamMembers.organizationId })
		.from(teamMembers)
		.where(eq(teamMembers.id, memberId));
	return row?.organizationId ?? null;
}

function rosterName(user: SignedInUser): string {
	const name = user.name.trim().slice(0, 80).trim();
	return name || user.email.split("@")[0] || "Owner";
}

/** Creates an organization with the signed-in user as its linked owner. */
export async function createOrganization(
	name: string,
	user: SignedInUser,
): Promise<OrganizationSummary> {
	const orgId = `org-${crypto.randomUUID()}`;
	const memberId = `member-${crypto.randomUUID()}`;
	await db.transaction(async (tx) => {
		await tx.insert(organizations).values({ id: orgId, name });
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
	});
	return { id: orgId, name, role: "owner", teamMemberId: memberId };
}

export async function renameOrganization(
	orgId: string,
	name: string,
): Promise<void> {
	await db
		.update(organizations)
		.set({ name })
		.where(eq(organizations.id, orgId));
}

/**
 * Deletes the organization and everything in it. Tasks go before groups (grouped
 * tasks restrict group deletion); rosters, schedules, occurrences and calendar
 * feeds follow their parents by cascade.
 */
export async function deleteOrganization(orgId: string): Promise<void> {
	await db.transaction(async (tx) => {
		await tx.delete(tasks).where(eq(tasks.organizationId, orgId));
		await tx.delete(taskGroups).where(eq(taskGroups.organizationId, orgId));
		await tx.delete(teams).where(eq(teams.organizationId, orgId));
		await tx.delete(absences).where(eq(absences.organizationId, orgId));
		await tx.delete(teamMembers).where(eq(teamMembers.organizationId, orgId));
		await tx.delete(organizations).where(eq(organizations.id, orgId));
	});
}

/** Switches a non-owner between admin and member. Returns false if nothing changed. */
export async function setMemberRole(
	orgId: string,
	memberId: string,
	role: Exclude<OrgRole, "owner">,
): Promise<boolean> {
	return db.transaction(async (tx) => {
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
		await bumpRevision(tx, orgId);
		return true;
	});
}

/**
 * Hands ownership to another active, account-linked member. The previous owner
 * stays on as an admin.
 */
export async function transferOwnership(
	orgId: string,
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
		.returning({ organizationId: teamMembers.organizationId });
	for (const row of rows) await bumpRevision(db, row.organizationId);
}
