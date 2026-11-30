/**
 * Makes an existing user the owner of an organization, e.g. the `default`
 * organization created by migration 0005, which starts without an owner.
 * The user must have signed in at least once. Usage:
 *   bun run org:set-owner <organization id or slug> <email>
 */
import { and, eq, or, sql } from "drizzle-orm";
import { authUser } from "../src/db/auth-schema";
import { db } from "../src/db/client";
import { organizations, teamMembers } from "../src/db/schema";

const [orgRef, rawEmail] = process.argv.slice(2);
if (!orgRef || !rawEmail) {
	console.error(
		"Usage: bun run org:set-owner <organization id or slug> <email>",
	);
	process.exit(1);
}
const email = rawEmail.trim().toLowerCase();

const [organization] = await db
	.select({ id: organizations.id })
	.from(organizations)
	.where(or(eq(organizations.id, orgRef), eq(organizations.slug, orgRef)));
if (!organization) {
	console.error(`Organization “${orgRef}” not found.`);
	process.exit(1);
}
const orgId = organization.id;
const [user] = await db
	.select({ id: authUser.id, name: authUser.name })
	.from(authUser)
	.where(sql`lower(${authUser.email}) = ${email}`);
if (!user) {
	console.error(`No user with ${email}; they must sign in once first.`);
	process.exit(1);
}

await db.transaction(async (tx) => {
	const [existing] = await tx
		.select({ id: teamMembers.id, userId: teamMembers.userId })
		.from(teamMembers)
		.where(
			and(
				eq(teamMembers.organizationId, orgId),
				sql`(${teamMembers.userId} = ${user.id} OR lower(${teamMembers.email}) = ${email})`,
			),
		)
		.limit(1);
	if (existing?.userId && existing.userId !== user.id)
		throw new Error(`${email} is on the roster but linked to another account.`);
	// Only one owner per organization: demote the current one first.
	await tx
		.update(teamMembers)
		.set({ role: "admin" })
		.where(
			and(eq(teamMembers.organizationId, orgId), eq(teamMembers.role, "owner")),
		);
	if (existing) {
		await tx
			.update(teamMembers)
			.set({ role: "owner", active: true, userId: user.id })
			.where(eq(teamMembers.id, existing.id));
	} else {
		await tx.insert(teamMembers).values({
			id: `member-${crypto.randomUUID()}`,
			organizationId: orgId,
			name: user.name.trim().slice(0, 80).trim() || email.split("@")[0] || email,
			email,
			userId: user.id,
			role: "owner",
		});
	}
	await tx
		.update(organizations)
		.set({ revision: sql`${organizations.revision} + 1` })
		.where(eq(organizations.id, orgId));
});
console.info(`${email} now owns “${orgRef}”.`);
process.exit(0);
