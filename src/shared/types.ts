import type { Feature } from "./features";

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
  /**
   * Marks a day off added for a public holiday (see `withPublicHolidays`).
   * Such days are paid: they lower the week's contract hours instead of
   * spreading them over the other days. Never stored.
   */
  publicHoliday?: true;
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

/** What an uploaded file is for; decides its formats, size and who may download it. */
export const fileKindValues = ["image", "receipt"] as const;

export const orgRoleValues = ["owner", "admin", "member"] as const;

export type OrgRole = (typeof orgRoleValues)[number];

/** An organization the signed-in user belongs to, with their role in it. */
export interface OrganizationSummary {
  id: string;
  name: string;
  /** Unique address used in URLs, e.g. `/o/facilities-zurich`. */
  slug: string;
  /** The logo's file; null when the organization has none. */
  logoFileId: string | null;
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
  /**
   * The uploaded photo's file; null shows the Gravatar for the email.
   * Managed through the avatar endpoints, never through state saves.
   */
  avatarFileId: string | null;
  active: boolean;
  schedule: WorkSchedule;
  /** Contracted weekly working hours. */
  weeklyHours: number | null;
  /** Holiday entitlement per calendar year, in working days. */
  vacationDays: number | null;
  /** The public holiday calendar (region) whose holidays are days off; null for none. */
  holidayCalendarId: string | null;
}

type TeamMemberDraft = Omit<
  TeamMember,
  "accountLinked" | "role" | "avatarFileId"
> & {
  accountLinked?: boolean;
  role?: OrgRole;
  avatarFileId?: string | null;
};

/** The signed-in user as seen from inside one organization. */
export interface Viewer {
  userId: string;
  name: string;
  email: string;
  organizationId: string;
  organizationSlug: string;
  organizationName: string;
  /** The logo's file; null when the organization has none. */
  organizationLogoFileId: string | null;
  /** ISO 4217 code pre-selected for new expenses. */
  organizationCurrency: string;
  /** Currencies offered for expenses, including the default. */
  organizationCurrencies: string[];
  teamMemberId: string;
  role: OrgRole;
  /** Owners and admins configure the plan. */
  isAdmin: boolean;
  /** Roles follow identity provider groups (see `RoleMapping`) and are locked in the app. */
  rolesFromGroups: boolean;
  /** The features members have unless overridden for them. */
  organizationFeatures: Feature[];
  /** The features this viewer can use (see `viewerFeatures`). */
  features: Feature[];
  /**
   * The viewer's own features, without what administrators get from other
   * members. Decides access to the viewer's own use of a feature, such as
   * opening receipts.
   */
  ownFeatures: Feature[];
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
  /**
   * Public holidays by region. Read-only in the plan: they change through
   * the `/holidays` endpoints, and state saves ignore them.
   */
  holidayCalendars: HolidayCalendar[];
}

/** Where public holidays can be imported from; see `src/server/holiday-sources.ts`. */
export const holidayProviderValues = ["date-holidays", "openholidays"] as const;

export type HolidayProvider = (typeof holidayProviderValues)[number];

/** The region a calendar imports its holidays from. */
export interface HolidaySource {
  provider: HolidayProvider;
  /** ISO 3166-1 alpha-2, e.g. "CH". */
  country: string;
  /** The provider's code for a state, canton or municipality (e.g. "AG", "CH-AG-AA"); null for the whole country. */
  region: string | null;
}

/** A day off for everyone assigned to the calendar. */
export interface PublicHoliday {
  date: string;
  name: string;
  /** Added by hand rather than taken from the source. */
  custom: boolean;
}

/** A region's public holidays, e.g. "Aarau" or "Katowice". */
export interface HolidayCalendar {
  id: string;
  name: string;
  /** Null for a calendar kept entirely by hand. */
  source: HolidaySource | null;
  /** Sorted by date, at most one per date. */
  holidays: PublicHoliday[];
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
  /** The project the time was spent on, if any. */
  projectId: string | null;
  /** A task of that project; requires `projectId`. */
  taskId: string | null;
  /** Set by the server when the task's Jira issue gets this time as a worklog. */
  worklog?: WorklogState | null;
}

/** Whether a time entry reached Jira as a worklog. */
interface WorklogState {
  issueKey: string;
  logged: boolean;
  error: string | null;
}

export const issueProviderValues = ["github", "jira"] as const;

export type IssueProvider = (typeof issueProviderValues)[number];

/** A link to an issue in an external tracker, e.g. `acme/app#12` or `OPS-7`. */
export interface IssueLink {
  provider: IssueProvider;
  /** `owner/repo#number` for GitHub, `KEY-123` for Jira. */
  key: string;
  url: string;
}

/** What a tracker tells us about an issue. */
export interface IssueDetails {
  title: string;
  /** The tracker's own status, e.g. "open", "closed" or "In Progress". */
  status: string;
  /** Closed in GitHub, or in Jira's "Done" status category. */
  closed: boolean;
}

/** An issue as listed by its tracker, for importing it as a task. */
export interface TrackerIssue extends IssueDetails {
  issue: IssueLink;
  /** The task already linked to it in the project, if any. */
  taskId: string | null;
}

/**
 * An organization's connection to GitHub or Jira. The token stays on the
 * server; administrators see the account it belongs to.
 */
export interface Integration {
  provider: IssueProvider;
  /** Jira site origin; null for GitHub. */
  baseUrl: string | null;
  /** Jira account email; null for GitHub. */
  email: string | null;
  /** The account the token belongs to, as the tracker names it. */
  account: string;
  /** IANA time zone for Jira worklog start times. */
  timeZone: string;
  /** Path of the webhook endpoint to register in the tracker. */
  webhookPath: string;
  webhookSecret: string;
  lastSyncAt: string | null;
  lastError: string | null;
}

/** What a sync changed. */
export interface SyncResult {
  created: number;
  updated: number;
  worklogs: number;
  failed: number;
}

/**
 * Where a project's issues live: a GitHub repository (`owner/repo`) or a Jira
 * project (`KEY` on `baseUrl`). Lets people link an issue by number or key alone.
 */
export interface IssueSource {
  provider: IssueProvider;
  project: string;
  /** Jira site origin, e.g. `https://acme.atlassian.net`; null for GitHub. */
  baseUrl: string | null;
}

/** Work that time can be booked to. Archived projects keep their time but can't take new entries. */
export interface Project {
  id: string;
  name: string;
  /** Who the work is for; empty for internal projects. */
  client: string;
  description: string;
  archived: boolean;
  issueSource: IssueSource | null;
  /** Sync and webhooks add new open issues of the issue source as tasks. */
  autoImport: boolean;
  /** Time booked to Jira-linked tasks is logged on the issue as worklogs. */
  logWork: boolean;
}

export interface ProjectTask {
  id: string;
  projectId: string;
  name: string;
  /** Done tasks stay on their time entries but can't take new ones. */
  done: boolean;
  issue: IssueLink | null;
  /** The issue's status in its tracker at the last sync; empty if never synced. */
  issueStatus: string;
}

/** Projects with their tasks and how much time was booked to each. */
export interface ProjectCatalog {
  projects: Project[];
  tasks: ProjectTask[];
  /** Tracked minutes by project and by task id: everyone's for administrators, otherwise the viewer's own. */
  minutes: Record<string, number>;
}

export const expenseStatusValues = [
  "pending",
  "approved",
  "rejected",
  "reimbursed",
] as const;

export type ExpenseStatus = (typeof expenseStatusValues)[number];

/**
 * What a team member can ask for once an expense is approved: to remove it,
 * or (once reimbursed) to lower its amount.
 */
export const expenseRequestKindValues = ["remove", "reduce"] as const;
export type ExpenseRequestKind = (typeof expenseRequestKindValues)[number];

export const expenseRequestStatusValues = [
  "pending",
  "accepted",
  "declined",
] as const;

/** A team member's open request to remove or lower an approved expense. */
export interface ExpenseChangeRequest {
  id: string;
  kind: ExpenseRequestKind;
  /** The amount asked for, for `reduce`; null for `remove`. */
  amountCents: number | null;
  reason: string;
  createdAt: string;
}

/**
 * Money owed back on a reimbursed expense after a removal or a lower amount
 * was accepted. It is offset against the person's next reimbursements in the
 * same currency, or marked repaid by an administrator.
 */
export interface ExpenseRepayment {
  id: string;
  amountCents: number;
  currency: string;
  reason: string;
  createdAt: string;
  /** How much of it is settled, by offsets or repayment. */
  settledCents: number;
  /** Set when an administrator marked the rest repaid. */
  repaidAt: string | null;
}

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
  receipt: { fileId: string; name: string; type: string; size: number } | null;
  createdAt: string;
  /** The owner's pending request to remove or lower it, if any. */
  changeRequest: ExpenseChangeRequest | null;
  /** Amounts owed back after accepted requests on the reimbursed expense. */
  repayments: ExpenseRepayment[];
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

/**
 * What a notification is about: a request waiting for the viewer's decision
 * (administrators), or a decision on one of the viewer's own requests.
 */
type NotificationEvent = "requested" | "approved" | "rejected" | "reimbursed";

interface NotificationBase {
  /** Unique per event, so a later decision on the same request is new again. */
  key: string;
  id: string;
  event: NotificationEvent;
  memberId: string;
  memberName: string;
  /** Who decided, for decisions; null for requests or a removed reviewer. */
  reviewerName: string | null;
  /** ISO timestamp of the request or the decision. */
  at: string;
}

export type AppNotification =
  | (NotificationBase & {
      kind: "absence";
      absence: Pick<
        Absence,
        "type" | "startDate" | "endDate" | "startTime" | "endTime" | "note"
      >;
    })
  | (NotificationBase & {
      kind: "expense";
      expense: Pick<
        Expense,
        "date" | "amountCents" | "currency" | "comment" | "reviewNote"
      >;
      /**
       * Set when the notification is about a request to remove or lower the
       * expense rather than the expense itself.
       */
      change?: {
        requestId: string;
        kind: ExpenseRequestKind;
        amountCents: number | null;
        reason: string;
        decisionNote: string;
      };
    });

export interface NotificationFeed {
  /**
   * Newest first: pending requests from other people (administrators only)
   * and recent decisions on the viewer's own requests.
   */
  items: AppNotification[];
  /** When the viewer last opened their notifications; later items are unread. */
  seenAt: string | null;
}
