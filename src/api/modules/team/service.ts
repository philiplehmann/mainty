import { and, eq, sql } from "drizzle-orm";
import { db } from "../../../db/client";
import { organizations, teamMembers } from "../../../db/schema";
import type { MaintenanceState, WorkSchedule } from "../../../types";
import { type ChangeResult, reject, saveChange } from "../state/service";

type NewMember = Omit<
	MaintenanceState["team"][number],
	"accountLinked" | "role"
>;

export function addMember(orgId: string, member: NewMember) {
	return saveChange(
		orgId,
		(current) => ({
			...current,
			team: [
				...current.team,
				{ ...member, accountLinked: false, role: "member" },
			],
		}),
		"Unable to add team member.",
	);
}

export function setSchedule(
	orgId: string,
	memberId: string,
	schedule: WorkSchedule,
): Promise<ChangeResult> {
	return saveChange(
		orgId,
		(current) => {
			if (!current.team.some((member) => member.id === memberId))
				return reject(404, "Team member not found.");
			return {
				...current,
				team: current.team.map((member) =>
					member.id === memberId ? { ...member, schedule } : member,
				),
			};
		},
		"Unable to save the working schedule.",
	);
}

/** Detaches a roster entry from its account. Returns an error, or null. */
export async function unlinkMember(
	orgId: string,
	memberId: string,
): Promise<{ status: 400 | 404; error: string } | null> {
	const memberInOrg = and(
		eq(teamMembers.id, memberId),
		eq(teamMembers.organizationId, orgId),
	);
	const [member] = await db
		.select({ role: teamMembers.role })
		.from(teamMembers)
		.where(memberInOrg);
	if (!member) return { status: 404, error: "Team member not found." };
	if (member.role === "owner")
		return {
			status: 400,
			error: "Transfer ownership before unlinking the owner's account.",
		};
	await db.transaction(async (tx) => {
		await tx.update(teamMembers).set({ userId: null }).where(memberInOrg);
		await tx
			.update(organizations)
			.set({ revision: sql`${organizations.revision} + 1` })
			.where(eq(organizations.id, orgId));
	});
	return null;
}
