export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** A repeating working pattern. Both times null means the whole day. */
export interface WorkRule {
  id: string;
  weekdays: Weekday[];
  /** "HH:MM", inclusive. */
  startTime: string | null;
  /** "HH:MM", exclusive; "24:00" ends at midnight. */
  endTime: string | null;
  intervalWeeks: number;
  /** The pattern applies from this date; its week cycle counts from this date's Monday. */
  startDate: string;
  endDate: string | null;
}

/** A calendar entry that replaces the repeating patterns on one date. */
export interface WorkException {
  date: string;
  working: boolean;
  startTime: string | null;
  endTime: string | null;
}

export interface WorkSchedule {
  rules: WorkRule[];
  exceptions: WorkException[];
}

export const absenceTypeValues = [
  "vacation",
  "sick",
  "accident",
  "military",
  "training",
  "parental",
  "compensation",
  "other",
] as const;

export type AbsenceType = (typeof absenceTypeValues)[number];

/**
 * Absences recorded by administrators start approved; those a team member
 * requests wait for review. Rejected absences don't affect the plan.
 */
export const absenceStatusValues = ["pending", "approved", "rejected"] as const;

export type AbsenceStatus = (typeof absenceStatusValues)[number];

export const orgRoleValues = ["owner", "admin", "member"] as const;

export type OrgRole = (typeof orgRoleValues)[number];

/** An organization the signed-in user belongs to, with their role in it. */
export interface OrganizationSummary {
  id: string;
  name: string;
  /** Unique address used in URLs, e.g. `/o/facilities-zurich`. */
  slug: string;
  role: OrgRole;
  teamMemberId: string;
}

interface TeamMember {
  id: string;
  name: string;
  email: string | null;
  accountLinked: boolean;
  /** Managed through the role and ownership endpoints, never through state saves. */
  role: OrgRole;
  active: boolean;
  schedule: WorkSchedule;
  /** Contracted weekly working hours. */
  weeklyHours: number | null;
  /** Holiday entitlement per calendar year, in working days. */
  vacationDays: number | null;
}

type TeamMemberDraft = Omit<TeamMember, "accountLinked" | "role"> & {
  accountLinked?: boolean;
  role?: OrgRole;
};

/** The signed-in user as seen from inside one organization. */
export interface Viewer {
  userId: string;
  name: string;
  email: string;
  organizationId: string;
  organizationSlug: string;
  organizationName: string;
  teamMemberId: string;
  role: OrgRole;
  /** Owners and admins configure the plan. */
  isAdmin: boolean;
}

export interface AssignmentPolicy {
  mode: "fixed" | "rotation";
  /** Ordered list: fixed owner first, then backups; rotation order for rotating assignments. */
  memberIds: string[];
  rotationCycle: "week" | "occurrence";
  anchorDate: string;
}

interface TaskGroup {
  id: string;
  name: string;
  policy: AssignmentPolicy;
}

interface MaintenanceTask {
  id: string;
  title: string;
  description: string;
  groupId: string | null;
  /** Independent-task policy. Grouped tasks inherit the group's policy. */
  policy: AssignmentPolicy | null;
  weekdays: Weekday[];
  intervalWeeks: number;
  startDate: string;
  /** Optional "HH:MM" due time; assignees must be working at that time. */
  time: string | null;
}

interface Team {
  id: string;
  name: string;
  /** When true, members see each other's absences in their calendar feeds. */
  shareAbsences: boolean;
  memberIds: string[];
}

export interface Absence {
  id: string;
  memberId: string;
  type: AbsenceType;
  startDate: string;
  endDate: string;
  /** "HH:MM"; with `endTime`, the hours off on each date in the range. Null for whole days. */
  startTime: string | null;
  /** "HH:MM", exclusive; "24:00" ends at midnight. */
  endTime: string | null;
  note: string;
  /** Set by the server: see `absenceStatusValues`. */
  status: AbsenceStatus;
  /** Team member ID of the administrator who decided, or recorded it. */
  reviewedBy: string | null;
  /** ISO timestamp of the decision. */
  reviewedAt: string | null;
}

/** A message on an absence, between its owner and the administrators. */
export interface AbsenceMessage {
  id: string;
  absenceId: string;
  authorMemberId: string | null;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface OccurrenceRecord {
  completed?: boolean;
  assigneeOverrideId?: string;
}

export interface MaintenanceState {
  schemaVersion: 1;
  revision: number;
  team: TeamMemberDraft[];
  groups: TaskGroup[];
  tasks: MaintenanceTask[];
  teams: Team[];
  absences: Absence[];
  occurrences: Record<string, OccurrenceRecord>;
}

export interface PlannedOccurrence {
  id: string;
  taskId: string;
  taskTitle: string;
  taskDescription: string;
  groupId: string | null;
  groupName: string | null;
  date: string;
  plannedMemberId: string | null;
  assignedMemberId: string | null;
  /** The person who should have done the work but was unavailable. */
  unavailableMemberId: string | null;
  absenceType: AbsenceType | null;
  assignmentSource:
    | "planned"
    | "absence"
    | "non-working"
    | "manual"
    | "uncovered";
  completed: boolean;
}

/** Tracked working time on one date. A null end time is a running timer. */
export interface TimeEntry {
  id: string;
  memberId: string;
  date: string;
  /** "HH:MM" */
  startTime: string;
  /** "HH:MM", exclusive; "24:00" ends at midnight. Null while running. */
  endTime: string | null;
  comment: string;
}

export const expenseStatusValues = [
  "pending",
  "approved",
  "rejected",
  "reimbursed",
] as const;

export type ExpenseStatus = (typeof expenseStatusValues)[number];

export interface Expense {
  id: string;
  memberId: string;
  date: string;
  amountCents: number;
  currency: string;
  comment: string;
  status: ExpenseStatus;
  reviewNote: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  receipt: { name: string; type: string; size: number } | null;
  createdAt: string;
}

/** Field-level changes: `{ field: { from, to } }`, or the whole record on create/delete. */
export type AuditChanges =
  | { before?: unknown; after?: unknown }
  | Record<string, { from: unknown; to: unknown }>;

export interface AuditEvent {
  id: number;
  at: string;
  actorUserId: string | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  changes: AuditChanges | null;
}

/** Who makes a change, for the audit log. */
export interface Actor {
  userId: string | null;
  name: string;
}

/** Where a member's reimbursements are paid. Visible to the member and administrators. */
export interface PaymentDetails {
  /** Normalized: upper case, no spaces. */
  iban: string;
  bic: string | null;
  /** Street and building number. */
  street: string | null;
  postalCode: string | null;
  town: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
}

/** The organization's paying bank account and how expenses are booked. */
export interface FinanceSettings {
  iban: string | null;
  bic: string | null;
  /** Ledger account expenses are debited to, e.g. "6500" or "4660". */
  expenseAccount: string | null;
  /** Ledger account for amounts owed to employees, e.g. "2030" or "1755". */
  payableAccount: string | null;
  /** DATEV Beraternummer (1001–9999999). */
  datevConsultant: number | null;
  /** DATEV Mandantennummer (1–99999). */
  datevClient: number | null;
  /** First month of the fiscal year, 1–12. */
  fiscalYearStartMonth: number;
  /** Digits in a ledger account number (DATEV Sachkontenlänge), 4–8. */
  accountLength: number;
}
