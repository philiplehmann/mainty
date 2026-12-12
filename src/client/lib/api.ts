import type { CurrencySettings, ExchangeRates } from "../../shared/currency";
import type { FeatureOverrides, FeatureSettings } from "../../shared/features";
import type { MemberSummary } from "../../shared/member-summary";
import type { RoleMapping } from "../../shared/role-mapping";
import type { TimeReport } from "../../shared/timesheet";
import type {
  AbsenceMessage,
  AbsenceStatus,
  AuditEvent,
  Expense,
  ExpenseRequestKind,
  ExpenseStatus,
  FinanceSettings,
  Integration,
  IssueDetails,
  IssueLink,
  IssueProvider,
  MaintenanceState,
  NotificationFeed,
  OrganizationSummary,
  OrgRole,
  PaymentDetails,
  PlannedOccurrence,
  Project,
  ProjectCatalog,
  ProjectTask,
  SyncResult,
  TimeEntry,
  TrackerIssue,
  Viewer,
} from "../../shared/types";

const serverApiOrigin =
  (typeof process !== "undefined" && process.env.API_ORIGIN) ||
  "http://127.0.0.1:3001";

function apiUrl(path: string): string {
  return typeof window === "undefined" ? `${serverApiOrigin}${path}` : path;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(path), {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(body?.error ?? `Request failed (${response.status}).`);
  }
  return (await response.json()) as T;
}

/** Base path for an organization's API routes, addressed by its slug. */
export function orgPath(org: string, path = ""): string {
  return `/api/orgs/${encodeURIComponent(org)}${path}`;
}

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface OrganizationContext {
  state: MaintenanceState;
  viewer: Viewer;
}

/** The plan together with the signed-in user's role in the organization. */
export async function fetchOrganization(
  org: string,
): Promise<OrganizationContext> {
  const response = await fetch(apiUrl(orgPath(org, "/state")), {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  const body = (await response.json().catch(() => null)) as
    | (OrganizationContext & { error?: string })
    | null;
  if (!response.ok || !body?.state)
    throw new HttpError(
      body?.error ?? `Request failed (${response.status}).`,
      response.status,
    );
  return { state: body.state, viewer: body.viewer };
}

export async function fetchMaintenanceState(
  org: string,
): Promise<MaintenanceState> {
  return (await fetchOrganization(org)).state;
}

export function fetchSession(): Promise<{
  user: { id: string; name: string; email: string } | null;
  organizations: OrganizationSummary[];
}> {
  return request("/api/session");
}

export function putMaintenanceState(
  org: string,
  state: MaintenanceState,
): Promise<{
  conflict: boolean;
  state: MaintenanceState;
}> {
  return sendChange(orgPath(org, "/state"), "PUT", state);
}

function jsonRequest<T>(
  path: string,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  body?: unknown,
): Promise<T> {
  return request<T>(path, {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
}

export function createOrganization(
  name: string,
): Promise<{ organization: OrganizationSummary }> {
  return jsonRequest("/api/orgs", "POST", { name });
}

export function updateOrganization(
  org: string,
  changes: { name?: string; slug?: string },
): Promise<{ id: string; name: string; slug: string }> {
  return jsonRequest(orgPath(org), "PATCH", changes);
}

export function deleteOrganization(org: string): Promise<{ deleted: true }> {
  return jsonRequest(orgPath(org), "DELETE");
}

export function setMemberRole(
  org: string,
  memberId: string,
  role: Exclude<OrgRole, "owner">,
): Promise<{ state: MaintenanceState }> {
  return jsonRequest(
    orgPath(org, `/members/${encodeURIComponent(memberId)}/role`),
    "PUT",
    { role },
  );
}

export function transferOwnership(
  org: string,
  memberId: string,
): Promise<{ state: MaintenanceState }> {
  return jsonRequest(orgPath(org, "/transfer-ownership"), "POST", {
    memberId,
  });
}

export interface RoleMappingSettings {
  mapping: RoleMapping | null;
  /** Group roles need organization sign-in (OIDC). */
  oidcConfigured: boolean;
  /** The claim the server reads groups from. */
  groupsClaim: string;
  /** The viewer's groups at their latest sign-in; null if none was recorded. */
  yourGroups: string[] | null;
}

export function fetchRoleMapping(org: string): Promise<RoleMappingSettings> {
  return request(orgPath(org, "/role-mapping"));
}

export function saveRoleMapping(
  org: string,
  mapping: { ownerGroup: string | null; adminGroup: string | null },
): Promise<{ mapping: RoleMapping | null; state: MaintenanceState }> {
  return jsonRequest(orgPath(org, "/role-mapping"), "PUT", mapping);
}

export function fetchFeatureSettings(org: string): Promise<FeatureSettings> {
  return request(orgPath(org, "/features"));
}

export function saveOrganizationFeatures(
  org: string,
  features: string[],
): Promise<FeatureSettings> {
  return jsonRequest(orgPath(org, "/features"), "PUT", { features });
}

export function saveMemberFeatures(
  org: string,
  memberId: string,
  overrides: FeatureOverrides,
): Promise<FeatureSettings> {
  return jsonRequest(
    orgPath(org, `/members/${encodeURIComponent(memberId)}/features`),
    "PUT",
    overrides,
  );
}

/** Sends a targeted change; a 409 conflict resolves with the latest state. */
export async function sendChange(
  path: string,
  method: "POST" | "PUT" | "DELETE",
  body?: unknown,
): Promise<{ conflict: boolean; state: MaintenanceState }> {
  const response = await fetch(apiUrl(path), {
    method,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = (await response.json().catch(() => null)) as {
    conflict?: boolean;
    state?: MaintenanceState;
    error?: string;
  } | null;
  if (!result?.state || (!response.ok && response.status !== 409))
    throw new Error(result?.error ?? `Request failed (${response.status}).`);
  return { conflict: Boolean(result.conflict), state: result.state };
}

/** The signed-in member's private calendar subscription URL for one organization. */
export function fetchCalendarLink(org: string): Promise<{ url: string }> {
  return request(orgPath(org, "/calendar-link"));
}

/** Issues a new calendar URL; the previous one stops working. */
export function rotateCalendarLink(org: string): Promise<{ url: string }> {
  return request(orgPath(org, "/calendar-link/rotate"), { method: "POST" });
}

export function fetchTime(
  org: string,
  query: {
    from: string;
    to: string;
    memberId?: string;
    month?: string;
    today?: string;
  },
): Promise<TimeReport> {
  const params = new URLSearchParams({ from: query.from, to: query.to });
  if (query.memberId) params.set("memberId", query.memberId);
  if (query.month) params.set("month", query.month);
  if (query.today) params.set("today", query.today);
  return request(orgPath(org, `/time?${params}`));
}

export function saveTimeEntry(
  org: string,
  entry: TimeEntry,
  isNew: boolean,
): Promise<{ entry: TimeEntry }> {
  return isNew
    ? jsonRequest(orgPath(org, "/time"), "POST", entry)
    : jsonRequest(
        orgPath(org, `/time/${encodeURIComponent(entry.id)}`),
        "PUT",
        entry,
      );
}

export function deleteTimeEntry(org: string, id: string): Promise<unknown> {
  return jsonRequest(orgPath(org, `/time/${encodeURIComponent(id)}`), "DELETE");
}

export function startTimer(
  org: string,
  input: {
    date: string;
    time: string;
    comment?: string;
    projectId?: string | null;
    taskId?: string | null;
  },
): Promise<{ entry: TimeEntry }> {
  return jsonRequest(orgPath(org, "/time/start"), "POST", input);
}

export function fetchProjects(org: string): Promise<ProjectCatalog> {
  return request(orgPath(org, "/projects"));
}

export function saveProject(
  org: string,
  project: Project,
  isNew: boolean,
): Promise<{ project: Project }> {
  return isNew
    ? jsonRequest(orgPath(org, "/projects"), "POST", project)
    : jsonRequest(
        orgPath(org, `/projects/${encodeURIComponent(project.id)}`),
        "PUT",
        project,
      );
}

export function deleteProject(org: string, id: string): Promise<unknown> {
  return jsonRequest(
    orgPath(org, `/projects/${encodeURIComponent(id)}`),
    "DELETE",
  );
}

/** `issue` is the issue URL or reference as typed; empty for none. */
export interface ProjectTaskForm {
  id: string;
  name: string;
  done: boolean;
  issue: string;
}

export function saveProjectTask(
  org: string,
  projectId: string,
  task: ProjectTaskForm,
  isNew: boolean,
): Promise<{ task: ProjectTask }> {
  const base = `/projects/${encodeURIComponent(projectId)}/tasks`;
  return isNew
    ? jsonRequest(orgPath(org, base), "POST", task)
    : jsonRequest(
        orgPath(org, `${base}/${encodeURIComponent(task.id)}`),
        "PUT",
        task,
      );
}

export function deleteProjectTask(
  org: string,
  projectId: string,
  id: string,
): Promise<unknown> {
  return jsonRequest(
    orgPath(
      org,
      `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(id)}`,
    ),
    "DELETE",
  );
}

/** Reads an issue reference and, when the tracker answers, its title and status. */
export function lookupIssue(
  org: string,
  input: { projectId?: string; issue: string },
): Promise<{ issue: IssueLink; details: IssueDetails | null }> {
  return jsonRequest(orgPath(org, "/projects/issue-lookup"), "POST", input);
}

export function stopTimer(
  org: string,
  input: { date: string; time: string },
): Promise<{ entries: TimeEntry[]; notice: string | null }> {
  return jsonRequest(orgPath(org, "/time/stop"), "POST", input);
}

export function fetchExpenses(org: string): Promise<{ expenses: Expense[] }> {
  return request(orgPath(org, "/expenses"));
}

/** Creates (no id) or updates an expense from its form, including the receipt file. */
export function saveExpense(
  org: string,
  form: FormData,
  id?: string,
): Promise<{ expense: Expense }> {
  return request(
    orgPath(org, id ? `/expenses/${encodeURIComponent(id)}` : "/expenses"),
    { method: id ? "PUT" : "POST", body: form },
  );
}

export function deleteExpense(org: string, id: string): Promise<unknown> {
  return jsonRequest(
    orgPath(org, `/expenses/${encodeURIComponent(id)}`),
    "DELETE",
  );
}

export function reviewExpense(
  org: string,
  id: string,
  review: { status: ExpenseStatus; note: string },
): Promise<{ expense: Expense }> {
  return jsonRequest(
    orgPath(org, `/expenses/${encodeURIComponent(id)}/review`),
    "POST",
    review,
  );
}

const expensePath = (org: string, id: string, path = "") =>
  orgPath(org, `/expenses/${encodeURIComponent(id)}${path}`);

/** Asks to remove an approved expense or lower a reimbursed one. */
export function requestExpenseChange(
  org: string,
  id: string,
  body: { kind: ExpenseRequestKind; amount?: string; reason: string },
): Promise<{ expense: Expense }> {
  return jsonRequest(expensePath(org, id, "/requests"), "POST", body);
}

export function withdrawExpenseRequest(
  org: string,
  id: string,
  requestId: string,
): Promise<{ expense: Expense }> {
  return jsonRequest(
    expensePath(org, id, `/requests/${encodeURIComponent(requestId)}`),
    "DELETE",
  );
}

/** Accepts or declines a request; the expense is null once removed. */
export function decideExpenseRequest(
  org: string,
  id: string,
  requestId: string,
  decision: { accept: boolean; note: string },
): Promise<{ expense: Expense | null }> {
  return jsonRequest(
    expensePath(org, id, `/requests/${encodeURIComponent(requestId)}/decision`),
    "POST",
    decision,
  );
}

/** Records that what was owed back on an expense has been paid back. */
export function markRepaymentRepaid(
  org: string,
  id: string,
  repaymentId: string,
): Promise<{ expense: Expense }> {
  return jsonRequest(
    expensePath(
      org,
      id,
      `/repayments/${encodeURIComponent(repaymentId)}/repaid`,
    ),
    "POST",
  );
}

export type ExpenseReportFormat =
  | "xlsx"
  | "pdf"
  | "csv"
  | "pain001"
  | "datev"
  | "xbrl-gl"
  | "journal";

export interface ExpenseReportQuery {
  format: ExpenseReportFormat;
  from?: string;
  to?: string;
  status?: ExpenseStatus;
  memberId?: string;
  /** Payment files only: when the bank should pay. */
  executionDate?: string;
}

function expenseReportUrl(org: string, query: ExpenseReportQuery) {
  const params = new URLSearchParams(
    Object.entries(query).filter((entry): entry is [string, string] =>
      Boolean(entry[1]),
    ),
  );
  return orgPath(org, `/expenses/report?${params}`);
}

/** Downloads an expense report as a file and its suggested name. */
export async function fetchExpenseReport(
  org: string,
  query: ExpenseReportQuery,
): Promise<{ blob: Blob; name: string }> {
  const response = await fetch(apiUrl(expenseReportUrl(org, query)), {
    credentials: "include",
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(body?.error ?? `Request failed (${response.status}).`);
  }
  const name =
    /filename="([^"]+)"/.exec(
      response.headers.get("Content-Disposition") ?? "",
    )?.[1] ?? `expenses.${query.format}`;
  return { blob: await response.blob(), name };
}

export function fetchFinanceSettings(
  org: string,
): Promise<{ settings: FinanceSettings }> {
  return request(orgPath(org, "/finance"));
}

export function saveFinanceSettings(
  org: string,
  settings: FinanceSettings,
): Promise<{ settings: FinanceSettings }> {
  return jsonRequest(orgPath(org, "/finance"), "PUT", settings);
}

/** Changes the default expense currency and/or the currencies offered. */
export function saveCurrencySettings(
  org: string,
  change: Partial<CurrencySettings>,
): Promise<CurrencySettings> {
  return jsonRequest(orgPath(org, "/finance/currencies"), "PUT", change);
}

function paymentDetailsPath(org: string, memberId: string): string {
  return orgPath(
    org,
    `/members/${encodeURIComponent(memberId)}/payment-details`,
  );
}

export function fetchPaymentDetails(
  org: string,
  memberId: string,
): Promise<{ details: PaymentDetails | null }> {
  return request(paymentDetailsPath(org, memberId));
}

export function savePaymentDetails(
  org: string,
  memberId: string,
  details: PaymentDetails,
): Promise<{ details: PaymentDetails }> {
  return jsonRequest(paymentDetailsPath(org, memberId), "PUT", details);
}

export function deletePaymentDetails(
  org: string,
  memberId: string,
): Promise<unknown> {
  return jsonRequest(paymentDetailsPath(org, memberId), "DELETE");
}

/** Reference rates into the organization's currency; null when unavailable. */
export function fetchExchangeRates(
  org: string,
): Promise<{ exchangeRates: ExchangeRates | null }> {
  return request(orgPath(org, "/expenses/exchange-rates"));
}

/**
 * Where an uploaded file (logo, photo, receipt) is downloaded, or null for
 * none. A new upload always gets a new ID, so the URL is safe to cache.
 */
export function fileUrl(
  org: string,
  fileId: string | null | undefined,
): string | null {
  return fileId ? orgPath(org, `/files/${encodeURIComponent(fileId)}`) : null;
}

/**
 * A member's avatar image: their uploaded photo, else their Gravatar (fetched
 * by the server, so browsers never contact Gravatar), else null for initials.
 * The Gravatar answers 404 when there is none, and the avatar shows initials.
 */
export function avatarUrl(
  org: string,
  member: { id: string; email: string | null; avatarFileId?: string | null },
): string | null {
  if (member.avatarFileId) return fileUrl(org, member.avatarFileId);
  return member.email
    ? orgPath(org, `/team/${encodeURIComponent(member.id)}/gravatar`)
    : null;
}

function imageForm(file: File): FormData {
  const form = new FormData();
  form.set("file", file);
  return form;
}

export function uploadLogo(
  org: string,
  file: File,
): Promise<{ logoFileId: string | null }> {
  return request(orgPath(org, "/logo"), {
    method: "PUT",
    body: imageForm(file),
  });
}

export function removeLogo(
  org: string,
): Promise<{ logoFileId: string | null }> {
  return jsonRequest(orgPath(org, "/logo"), "DELETE");
}

/** Replaces (file) or removes (null) a member's photo. */
export function setAvatar(
  org: string,
  memberId: string,
  file: File | null,
): Promise<{ state: MaintenanceState }> {
  const path = orgPath(org, `/team/${encodeURIComponent(memberId)}/avatar`);
  return file
    ? request(path, { method: "PUT", body: imageForm(file) })
    : jsonRequest(path, "DELETE");
}

export function fetchAudit(
  org: string,
  query: {
    before?: number;
    entityType?: string;
    from?: string;
    to?: string;
    actor?: string;
    entityId?: string;
  },
): Promise<{ events: AuditEvent[]; hasMore: boolean }> {
  const params = new URLSearchParams();
  if (query.before) params.set("before", String(query.before));
  if (query.entityType) params.set("entityType", query.entityType);
  for (const key of ["from", "to", "actor", "entityId"] as const) {
    if (query[key]) params.set(key, query[key]);
  }
  return request(orgPath(org, `/audit?${params}`));
}

/** Requests waiting for the administrator's decision. */
export function fetchNotifications(org: string): Promise<NotificationFeed> {
  return request(orgPath(org, "/notifications"));
}

/** Marks every notification so far as read. */
export function markNotificationsSeen(
  org: string,
): Promise<{ seenAt: string }> {
  return jsonRequest(orgPath(org, "/notifications/seen"), "POST");
}

/** Messages on absences: all for administrators, own absences for members. */
export function fetchAbsenceMessages(
  org: string,
  memberId?: string,
): Promise<{ messages: AbsenceMessage[] }> {
  const params = new URLSearchParams();
  if (memberId) params.set("memberId", memberId);
  return request(orgPath(org, `/absences/messages?${params}`));
}

export function postAbsenceMessage(
  org: string,
  absenceId: string,
  body: string,
): Promise<{ message: AbsenceMessage }> {
  return jsonRequest(
    orgPath(org, `/absences/${encodeURIComponent(absenceId)}/messages`),
    "POST",
    { body },
  );
}

/** Approves, rejects or reopens an absence, with an optional message. */
export function reviewAbsence(
  org: string,
  absenceId: string,
  review: { status: AbsenceStatus; message?: string },
): Promise<{ conflict: boolean; state: MaintenanceState }> {
  return sendChange(
    orgPath(org, `/absences/${encodeURIComponent(absenceId)}/review`),
    "POST",
    review,
  );
}

export function fetchPlan(
  org: string,
  start: string,
  weeks: number,
): Promise<{ plan: PlannedOccurrence[] }> {
  return request(
    orgPath(org, `/plan?start=${encodeURIComponent(start)}&weeks=${weeks}`),
  );
}

export function fetchMemberSummary(
  org: string,
  memberId: string,
  today: string,
): Promise<MemberSummary> {
  return request(
    orgPath(
      org,
      `/members/${encodeURIComponent(memberId)}/summary?today=${encodeURIComponent(today)}`,
    ),
  );
}

export function fetchIntegrations(
  org: string,
): Promise<{ integrations: Integration[] }> {
  return request(orgPath(org, "/integrations"));
}

/** Checks the credentials with the tracker and stores them; an empty token keeps the stored one. */
export function connectIntegration(
  org: string,
  provider: IssueProvider,
  input: {
    token: string;
    baseUrl?: string;
    email?: string;
    timeZone: string;
  },
): Promise<{ integration: Integration }> {
  return jsonRequest(orgPath(org, `/integrations/${provider}`), "PUT", input);
}

export function disconnectIntegration(
  org: string,
  provider: IssueProvider,
): Promise<unknown> {
  return jsonRequest(orgPath(org, `/integrations/${provider}`), "DELETE");
}

export function fetchTrackerIssues(
  org: string,
  projectId: string,
): Promise<{ issues: TrackerIssue[] }> {
  return request(
    orgPath(org, `/projects/${encodeURIComponent(projectId)}/issues`),
  );
}

export function importTrackerIssues(
  org: string,
  projectId: string,
  issues: string[],
): Promise<{ tasks: ProjectTask[] }> {
  return jsonRequest(
    orgPath(org, `/projects/${encodeURIComponent(projectId)}/import`),
    "POST",
    { issues },
  );
}

export function syncProject(
  org: string,
  projectId: string,
): Promise<SyncResult> {
  return jsonRequest(
    orgPath(org, `/projects/${encodeURIComponent(projectId)}/sync`),
    "POST",
  );
}
