import { and, eq } from "drizzle-orm";
import { db, type Executor } from "./connection";
import { teamMembers } from "./schema";

/** Matches the roster entry `memberId` of the organization. */
export function memberInOrg(orgId: string, memberId: string) {
  return and(
    eq(teamMembers.id, memberId),
    eq(teamMembers.organizationId, orgId),
  );
}

/** The member's name, email and role, or null when not in the organization. */
export async function findMember(
  orgId: string,
  memberId: string,
  executor: Executor = db,
) {
  const [member] = await executor
    .select({
      name: teamMembers.name,
      email: teamMembers.email,
      role: teamMembers.role,
    })
    .from(teamMembers)
    .where(memberInOrg(orgId, memberId));
  return member ?? null;
}
