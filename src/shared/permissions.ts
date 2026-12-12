import type { OrgRole, Viewer } from "./types";

/** Who is asking: enough of the viewer to decide what they may touch. */
export type Requester = Pick<Viewer, "isAdmin" | "teamMemberId">;

/** Owners and administrators configure the plan and manage everyone. */
export function isAdminRole(role: OrgRole): boolean {
  return role !== "member";
}

/** Administrators manage everyone's records; members only their own. */
export function canManageMember(viewer: Requester, memberId: string): boolean {
  return viewer.isAdmin || viewer.teamMemberId === memberId;
}
