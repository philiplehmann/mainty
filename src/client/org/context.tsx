import { createContext, useContext } from "react";
import type {
  MaintenanceState,
  OrganizationSummary,
  Viewer,
} from "../../shared/types";
import type { ViewProps } from "../views/shared";

export type ChangeRequest = () => Promise<{
  conflict: boolean;
  state: MaintenanceState;
}>;

export interface ChangeOptions {
  /**
   * Shows a failure next to the form that made the change instead of in a
   * toast.
   */
  onError?: (message: string) => void;
}

/** Everything a page inside an organization needs: the plan and how to change it. */
export interface OrgContextValue {
  /** The organization's slug, used for API calls and links. */
  org: string;
  viewer: Viewer;
  state: MaintenanceState;
  /** The planner's "today" (YYYY-MM-DD). */
  today: string;
  organizations: OrganizationSummary[];
  /** True while a change is being saved. */
  saving: boolean;
  /** The 12 weeks from this week's Monday, for impact previews. */
  horizon: { start: string; end: string };
  notify: (message: string, error?: boolean) => void;
  /** Runs a state-changing request; resolves true when the change was saved. */
  run: (
    request: ChangeRequest,
    message: string,
    options?: ChangeOptions,
  ) => Promise<boolean>;
  /** Saves a whole edited copy of the plan. */
  save: (
    next: MaintenanceState,
    message: string,
    options?: ChangeOptions,
  ) => Promise<boolean>;
  /** Like `run`, and reloads the viewer, whose own role may have changed. */
  runMembershipChange: (
    request: () => Promise<{ state: MaintenanceState }>,
    message: string,
    options?: ChangeOptions,
  ) => Promise<boolean>;
  /** Props for the views that take them directly. */
  viewProps: ViewProps;
}

export const OrgContext = createContext<OrgContextValue | null>(null);

export function useOrg(): OrgContextValue {
  const value = useContext(OrgContext);
  if (!value) throw new Error("useOrg must be used inside an organization.");
  return value;
}

/** Administrators manage everyone; members manage their own records. */
export function canManageMember(viewer: Viewer, memberId: string): boolean {
  return viewer.isAdmin || viewer.teamMemberId === memberId;
}
