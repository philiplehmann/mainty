import type { OrgRole } from "./types";

/**
 * Identity provider groups that grant organization roles. While an organization
 * has one, roles follow each person's groups at sign-in and can't be changed in
 * the app.
 */
export interface RoleMapping {
  ownerGroup: string;
  /** Null: only the owner group grants more than member access. */
  adminGroup: string | null;
}

/** The role a set of identity provider groups grants under a mapping. */
export function roleForGroups(
  mapping: RoleMapping,
  groups: readonly string[],
): OrgRole {
  if (groups.includes(mapping.ownerGroup)) return "owner";
  if (mapping.adminGroup && groups.includes(mapping.adminGroup)) return "admin";
  return "member";
}

const MAX_GROUPS = 500;
const MAX_GROUP_LENGTH = 200;

/**
 * The group names in an OIDC groups claim: an array of strings, or a single
 * string. Anything else counts as no groups.
 */
export function parseGroupsClaim(claim: unknown): string[] {
  const values = Array.isArray(claim) ? claim : [claim];
  const groups = new Set<string>();
  for (const value of values) {
    if (typeof value !== "string") continue;
    const group = value.trim();
    if (group && group.length <= MAX_GROUP_LENGTH) groups.add(group);
    if (groups.size >= MAX_GROUPS) break;
  }
  return [...groups];
}
