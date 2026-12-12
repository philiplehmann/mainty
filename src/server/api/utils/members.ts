import { db, type Executor } from "../../db/connection";
import { findMember } from "../../db/members";
import { RequestError } from "./errors";

/** The organization's member `memberId`; 404 when there is none. */
export async function requireMember(
  orgId: string,
  memberId: string,
  executor: Executor = db,
) {
  const member = await findMember(orgId, memberId, executor);
  if (!member) throw new RequestError(404, "Team member not found.");
  return member;
}
