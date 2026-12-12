import type { OrganizationSummary } from "../types";

/** `GET /api/config`: what the sign-in page offers. */
export interface ConfigResponse {
  oidcConfigured: boolean;
  oidcDomain: string | null;
}

/** `GET /api/session`: the signed-in user, or null, and their organizations. */
export interface SessionResponse {
  user: { id: string; name: string; email: string } | null;
  organizations: OrganizationSummary[];
}
