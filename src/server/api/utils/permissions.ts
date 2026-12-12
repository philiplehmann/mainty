import { canManageMember, type Requester } from "../../../shared/permissions";
import { RequestError } from "./errors";

/** Throws unless the viewer is an administrator or `memberId` themselves. */
export function assertCanManageMember(
  viewer: Requester,
  memberId: string,
  message: string,
  status: 403 | 404 = 403,
): void {
  if (!canManageMember(viewer, memberId))
    throw new RequestError(status, message);
}

/**
 * The member a list is limited to: whoever an administrator asks for (or
 * everyone), and always the viewer themselves for team members. A team member
 * asking for someone else gets a 403 with `message`.
 */
export function listedMemberId(
  viewer: Requester,
  requested: string | undefined,
  message: string,
): string | undefined {
  if (viewer.isAdmin) return requested;
  if (requested && requested !== viewer.teamMemberId)
    throw new RequestError(403, message);
  return viewer.teamMemberId;
}
