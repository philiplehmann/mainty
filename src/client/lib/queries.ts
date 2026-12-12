import { queryOptions } from "@tanstack/react-query";
import { fetchOrganization, fetchSession, HttpError } from "./api";

/**
 * Query keys that several views read or refresh. A prefix such as
 * `keys.time(org)` also matches the longer keys under it.
 */
export const keys = {
  session: ["session"],
  organization: (org: string) => ["organization", org],
  state: (org: string) => ["maintenance-state", org],
  audit: (org: string) => ["audit", org],
  projects: (org: string) => ["projects", org],
  expenses: (org: string) => ["expenses", org],
  time: (org: string) => ["time", org],
  integrations: (org: string) => ["integrations", org],
} as const;

/** The signed-in user and their organizations. */
export const sessionQuery = queryOptions({
  queryKey: keys.session,
  queryFn: fetchSession,
});

/** One organization's plan and the viewer's role in it, by URL slug. */
export const organizationQuery = (slug: string) =>
  queryOptions({
    queryKey: keys.organization(slug),
    queryFn: () => fetchOrganization(slug),
    // A 4xx (signed out, not a member) won't change on retry.
    retry: (count, error) =>
      !(error instanceof HttpError && error.status < 500) && count < 1,
  });
