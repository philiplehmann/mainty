import type { Requester } from "../../../shared/permissions";
import { RequestError } from "./errors";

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
