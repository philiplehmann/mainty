import type { TSchema } from "@sinclair/typebox";
import type {
  AbsenceMessageResponse,
  AbsenceMessagesResponse,
  AbsenceReview,
} from "../../shared/api/absences";
import type { AuditQuery, AuditResponse } from "../../shared/api/audit";
import type { CalendarLinkResponse } from "../../shared/api/calendar";
import type { DeletedResponse, ErrorResponse } from "../../shared/api/common";
import type {
  ExchangeRatesResponse,
  ExpenseChangeRequest,
  ExpenseDecision,
  ExpenseDecisionResponse,
  ExpenseReportQuery,
  ExpenseResponse,
  ExpenseReview,
  ExpensesResponse,
} from "../../shared/api/expenses";
import type {
  CurrencyChange,
  FinanceSettingsResponse,
  PaymentDetailsResponse,
  SavedPaymentDetailsResponse,
} from "../../shared/api/finance";
import type {
  HolidayCalendarCreatedResponse,
  HolidayCalendarInput,
  HolidayCountriesResponse,
  HolidayRegionsResponse,
  HolidaySourcesResponse,
  HolidaySuggestionsQuery,
  HolidaySuggestionsResponse,
  HolidayYearInput,
} from "../../shared/api/holidays";
import type {
  IntegrationConnect,
  IntegrationResponse,
  IntegrationsResponse,
} from "../../shared/api/integrations";
import type { NotificationsSeenResponse } from "../../shared/api/notifications";
import type {
  CreatedOrganizationResponse,
  LogoResponse,
  OrganizationUpdate,
  OrganizationUpdateResponse,
  RoleMappingInput,
  RoleMappingResponse,
  RoleMappingSettings,
} from "../../shared/api/organizations";
import type {
  ImportedTasksResponse,
  IssueLookupInput,
  IssueLookupResponse,
  ProjectResponse,
  ProjectTaskInput,
  ProjectTaskResponse,
  TrackerIssuesResponse,
} from "../../shared/api/projects";
import type { SessionResponse } from "../../shared/api/session";
import type {
  ChangeResponse,
  OrganizationStateResponse,
  PlanResponse,
  StateResponse,
} from "../../shared/api/state";
import type {
  TimeEntryResponse,
  TimeQuery,
  TimerStart,
  TimerStop,
  TimerStopResponse,
  WorkHoursReportResponse,
  WorkReportQuery,
} from "../../shared/api/time";
import type { CurrencySettings } from "../../shared/currency";
import type { FeatureOverrides, FeatureSettings } from "../../shared/features";
import type { MemberSummary } from "../../shared/member-summary";
import type { TimeReport } from "../../shared/timesheet";
import type {
  FinanceSettings,
  HolidayProvider,
  IssueProvider,
  MaintenanceState,
  NotificationFeed,
  OrgRole,
  PaymentDetails,
  Project,
  ProjectCatalog,
  SyncResult,
  TimeEntry,
} from "../../shared/types";
import type { Models } from "./validation";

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
    const body = (await response
      .json()
      .catch(() => null)) as Partial<ErrorResponse> | null;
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

/** The plan together with the signed-in user's role in the organization. */
export async function fetchOrganization(
  org: string,
): Promise<OrganizationStateResponse> {
  const response = await fetch(apiUrl(orgPath(org, "/state")), {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  const body = (await response.json().catch(() => null)) as
    | (OrganizationStateResponse & Partial<ErrorResponse>)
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

export function fetchSession(): Promise<SessionResponse> {
  return request("/api/session");
}

export function putMaintenanceState(
  org: string,
  state: MaintenanceState,
): Promise<ChangeResponse> {
  // Holiday calendars change through their own endpoints; saves ignore them.
  const { holidayCalendars: _, ...plan } = state;
  return sendChange(
    orgPath(org, "/state"),
    "PUT",
    plan,
    (m) => m.StateModel.state,
  );
}

/** Picks the route's shared request schema; see `models` in ./validation. */
export type SchemaPick = (models: Models) => TSchema;

/**
 * Throws the message a form shows when `body` breaks the route's shared
 * schema, so bad input fails before the request instead of with a 422. The
 * validator and schemas load on the first request that sends data.
 */
async function assertInput(pick: SchemaPick | undefined, body: unknown) {
  if (!pick) return;
  let validation: typeof import("./validation");
  try {
    validation = await import("./validation");
  } catch {
    // After a deploy, an open tab can't load the old chunk; the server
    // still validates, so send the request unchecked.
    return;
  }
  const error = validation.inputError(pick(validation.models), body);
  if (error) throw new Error(error);
}

async function jsonRequest<T>(
  path: string,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  body?: unknown,
  schema?: SchemaPick,
): Promise<T> {
  await assertInput(schema, body);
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
): Promise<CreatedOrganizationResponse> {
  return jsonRequest(
    "/api/orgs",
    "POST",
    { name },
    (m) => m.OrganizationModel.name,
  );
}

export function updateOrganization(
  org: string,
  changes: OrganizationUpdate,
): Promise<OrganizationUpdateResponse> {
  return jsonRequest(
    orgPath(org),
    "PATCH",
    changes,
    (m) => m.OrganizationModel.update,
  );
}

export function deleteOrganization(org: string): Promise<DeletedResponse> {
  return jsonRequest(orgPath(org), "DELETE");
}

export function setMemberRole(
  org: string,
  memberId: string,
  role: Exclude<OrgRole, "owner">,
): Promise<StateResponse> {
  return jsonRequest(
    orgPath(org, `/members/${encodeURIComponent(memberId)}/role`),
    "PUT",
    { role },
    (m) => m.OrganizationModel.role,
  );
}

export function transferOwnership(
  org: string,
  memberId: string,
): Promise<StateResponse> {
  return jsonRequest(
    orgPath(org, "/transfer-ownership"),
    "POST",
    { memberId },
    (m) => m.OrganizationModel.transfer,
  );
}

export function fetchRoleMapping(org: string): Promise<RoleMappingSettings> {
  return request(orgPath(org, "/role-mapping"));
}

export function saveRoleMapping(
  org: string,
  mapping: RoleMappingInput,
): Promise<RoleMappingResponse> {
  return jsonRequest(
    orgPath(org, "/role-mapping"),
    "PUT",
    mapping,
    (m) => m.OrganizationModel.roleMapping,
  );
}

export function fetchFeatureSettings(org: string): Promise<FeatureSettings> {
  return request(orgPath(org, "/features"));
}

export function saveOrganizationFeatures(
  org: string,
  features: string[],
): Promise<FeatureSettings> {
  return jsonRequest(
    orgPath(org, "/features"),
    "PUT",
    { features },
    (m) => m.OrganizationModel.features,
  );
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
    (m) => m.OrganizationModel.memberFeatures,
  );
}

/** Sends a targeted change; a 409 conflict resolves with the latest state. */
export async function sendChange(
  path: string,
  method: "POST" | "PUT" | "DELETE",
  body?: unknown,
  schema?: SchemaPick,
): Promise<ChangeResponse> {
  await assertInput(schema, body);
  const response = await fetch(apiUrl(path), {
    method,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = (await response.json().catch(() => null)) as
    | (Partial<ChangeResponse> & Partial<ErrorResponse>)
    | null;
  if (!result?.state || (!response.ok && response.status !== 409))
    throw new Error(result?.error ?? `Request failed (${response.status}).`);
  return { conflict: Boolean(result.conflict), state: result.state };
}

/** The signed-in member's private calendar subscription URL for one organization. */
export function fetchCalendarLink(org: string): Promise<CalendarLinkResponse> {
  return request(orgPath(org, "/calendar-link"));
}

/** Issues a new calendar URL; the previous one stops working. */
export function rotateCalendarLink(org: string): Promise<CalendarLinkResponse> {
  return request(orgPath(org, "/calendar-link/rotate"), { method: "POST" });
}

export function fetchTime(org: string, query: TimeQuery): Promise<TimeReport> {
  const params = new URLSearchParams({ from: query.from, to: query.to });
  if (query.memberId) params.set("memberId", query.memberId);
  if (query.month) params.set("month", query.month);
  if (query.today) params.set("today", query.today);
  return request(orgPath(org, `/time?${params}`));
}

function workReportUrl(org: string, query: WorkReportQuery) {
  const params = new URLSearchParams(
    Object.entries(query).filter((entry): entry is [string, string] =>
      Boolean(entry[1]),
    ),
  );
  return orgPath(org, `/time/report?${params}`);
}

/** The work-hour report the charts and tables are drawn from. */
export function fetchWorkHours(
  org: string,
  query: Omit<WorkReportQuery, "format">,
): Promise<WorkHoursReportResponse> {
  return request(workReportUrl(org, { ...query, format: "json" }));
}

/** Downloads a work-hour report as a file and its suggested name. */
export async function downloadWorkHours(
  org: string,
  query: WorkReportQuery,
): Promise<{ blob: Blob; name: string }> {
  const response = await fetch(apiUrl(workReportUrl(org, query)), {
    credentials: "include",
  });
  if (!response.ok) {
    const body = (await response
      .json()
      .catch(() => null)) as Partial<ErrorResponse> | null;
    throw new Error(body?.error ?? `Request failed (${response.status}).`);
  }
  const name =
    /filename="([^"]+)"/.exec(
      response.headers.get("Content-Disposition") ?? "",
    )?.[1] ?? `work-hours-${query.from}-to-${query.to}.${query.format}`;
  return { blob: await response.blob(), name };
}

export function saveTimeEntry(
  org: string,
  entry: TimeEntry,
  isNew: boolean,
): Promise<TimeEntryResponse> {
  return isNew
    ? jsonRequest(
        orgPath(org, "/time"),
        "POST",
        entry,
        (m) => m.TimeModel.entry,
      )
    : jsonRequest(
        orgPath(org, `/time/${encodeURIComponent(entry.id)}`),
        "PUT",
        entry,
        (m) => m.TimeModel.entry,
      );
}

export function deleteTimeEntry(
  org: string,
  id: string,
): Promise<DeletedResponse> {
  return jsonRequest(orgPath(org, `/time/${encodeURIComponent(id)}`), "DELETE");
}

export function startTimer(
  org: string,
  input: TimerStart,
): Promise<TimeEntryResponse> {
  return jsonRequest(
    orgPath(org, "/time/start"),
    "POST",
    input,
    (m) => m.TimeModel.start,
  );
}

export function fetchProjects(org: string): Promise<ProjectCatalog> {
  return request(orgPath(org, "/projects"));
}

export function saveProject(
  org: string,
  project: Project,
  isNew: boolean,
): Promise<ProjectResponse> {
  return isNew
    ? jsonRequest(
        orgPath(org, "/projects"),
        "POST",
        project,
        (m) => m.ProjectModel.project,
      )
    : jsonRequest(
        orgPath(org, `/projects/${encodeURIComponent(project.id)}`),
        "PUT",
        project,
        (m) => m.ProjectModel.project,
      );
}

export function deleteProject(
  org: string,
  id: string,
): Promise<DeletedResponse> {
  return jsonRequest(
    orgPath(org, `/projects/${encodeURIComponent(id)}`),
    "DELETE",
  );
}

export function saveProjectTask(
  org: string,
  projectId: string,
  task: ProjectTaskInput,
  isNew: boolean,
): Promise<ProjectTaskResponse> {
  const base = `/projects/${encodeURIComponent(projectId)}/tasks`;
  return isNew
    ? jsonRequest(orgPath(org, base), "POST", task, (m) => m.ProjectModel.task)
    : jsonRequest(
        orgPath(org, `${base}/${encodeURIComponent(task.id)}`),
        "PUT",
        task,
        (m) => m.ProjectModel.task,
      );
}

export function deleteProjectTask(
  org: string,
  projectId: string,
  id: string,
): Promise<DeletedResponse> {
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
  input: IssueLookupInput,
): Promise<IssueLookupResponse> {
  return jsonRequest(
    orgPath(org, "/projects/issue-lookup"),
    "POST",
    input,
    (m) => m.ProjectModel.lookup,
  );
}

export function stopTimer(
  org: string,
  input: TimerStop,
): Promise<TimerStopResponse> {
  return jsonRequest(
    orgPath(org, "/time/stop"),
    "POST",
    input,
    (m) => m.TimeModel.stop,
  );
}

export function fetchExpenses(org: string): Promise<ExpensesResponse> {
  return request(orgPath(org, "/expenses"));
}

/** Creates (no id) or updates an expense from its form, including the receipt file. */
export async function saveExpense(
  org: string,
  form: FormData,
  id?: string,
): Promise<ExpenseResponse> {
  // The receipt is a file; the other fields follow the shared form schema.
  await assertInput((m) => m.ExpenseModel.form, Object.fromEntries(form));
  return request(
    orgPath(org, id ? `/expenses/${encodeURIComponent(id)}` : "/expenses"),
    { method: id ? "PUT" : "POST", body: form },
  );
}

export function deleteExpense(
  org: string,
  id: string,
): Promise<DeletedResponse> {
  return jsonRequest(
    orgPath(org, `/expenses/${encodeURIComponent(id)}`),
    "DELETE",
  );
}

export function reviewExpense(
  org: string,
  id: string,
  review: ExpenseReview,
): Promise<ExpenseResponse> {
  return jsonRequest(
    orgPath(org, `/expenses/${encodeURIComponent(id)}/review`),
    "POST",
    review,
    (m) => m.ExpenseModel.review,
  );
}

const expensePath = (org: string, id: string, path = "") =>
  orgPath(org, `/expenses/${encodeURIComponent(id)}${path}`);

/** Asks to remove an approved expense or lower a reimbursed one. */
export function requestExpenseChange(
  org: string,
  id: string,
  body: ExpenseChangeRequest,
): Promise<ExpenseResponse> {
  return jsonRequest(
    expensePath(org, id, "/requests"),
    "POST",
    body,
    (m) => m.ExpenseModel.changeRequest,
  );
}

export function withdrawExpenseRequest(
  org: string,
  id: string,
  requestId: string,
): Promise<ExpenseResponse> {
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
  decision: ExpenseDecision,
): Promise<ExpenseDecisionResponse> {
  return jsonRequest(
    expensePath(org, id, `/requests/${encodeURIComponent(requestId)}/decision`),
    "POST",
    decision,
    (m) => m.ExpenseModel.decision,
  );
}

/** Records that what was owed back on an expense has been paid back. */
export function markRepaymentRepaid(
  org: string,
  id: string,
  repaymentId: string,
): Promise<ExpenseResponse> {
  return jsonRequest(
    expensePath(
      org,
      id,
      `/repayments/${encodeURIComponent(repaymentId)}/repaid`,
    ),
    "POST",
  );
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
    const body = (await response
      .json()
      .catch(() => null)) as Partial<ErrorResponse> | null;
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
): Promise<FinanceSettingsResponse> {
  return request(orgPath(org, "/finance"));
}

export function saveFinanceSettings(
  org: string,
  settings: FinanceSettings,
): Promise<FinanceSettingsResponse> {
  return jsonRequest(
    orgPath(org, "/finance"),
    "PUT",
    settings,
    (m) => m.FinanceModel.settings,
  );
}

/** Changes the default expense currency and/or the currencies offered. */
export function saveCurrencySettings(
  org: string,
  change: CurrencyChange,
): Promise<CurrencySettings> {
  return jsonRequest(
    orgPath(org, "/finance/currencies"),
    "PUT",
    change,
    (m) => m.FinanceModel.currencies,
  );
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
): Promise<PaymentDetailsResponse> {
  return request(paymentDetailsPath(org, memberId));
}

export function savePaymentDetails(
  org: string,
  memberId: string,
  details: PaymentDetails,
): Promise<SavedPaymentDetailsResponse> {
  return jsonRequest(
    paymentDetailsPath(org, memberId),
    "PUT",
    details,
    (m) => m.FinanceModel.paymentDetails,
  );
}

export function deletePaymentDetails(
  org: string,
  memberId: string,
): Promise<DeletedResponse> {
  return jsonRequest(paymentDetailsPath(org, memberId), "DELETE");
}

/** Reference rates into the organization's currency; null when unavailable. */
export function fetchExchangeRates(
  org: string,
): Promise<ExchangeRatesResponse> {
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

export function uploadLogo(org: string, file: File): Promise<LogoResponse> {
  return request(orgPath(org, "/logo"), {
    method: "PUT",
    body: imageForm(file),
  });
}

export function removeLogo(org: string): Promise<LogoResponse> {
  return jsonRequest(orgPath(org, "/logo"), "DELETE");
}

/** Replaces (file) or removes (null) a member's photo. */
export function setAvatar(
  org: string,
  memberId: string,
  file: File | null,
): Promise<StateResponse> {
  const path = orgPath(org, `/team/${encodeURIComponent(memberId)}/avatar`);
  return file
    ? request(path, { method: "PUT", body: imageForm(file) })
    : jsonRequest(path, "DELETE");
}

export function fetchAudit(
  org: string,
  query: Omit<AuditQuery, "limit">,
): Promise<AuditResponse> {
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
): Promise<NotificationsSeenResponse> {
  return jsonRequest(orgPath(org, "/notifications/seen"), "POST");
}

/** Messages on absences: all for administrators, own absences for members. */
export function fetchAbsenceMessages(
  org: string,
  memberId?: string,
): Promise<AbsenceMessagesResponse> {
  const params = new URLSearchParams();
  if (memberId) params.set("memberId", memberId);
  return request(orgPath(org, `/absences/messages?${params}`));
}

export function postAbsenceMessage(
  org: string,
  absenceId: string,
  body: string,
): Promise<AbsenceMessageResponse> {
  return jsonRequest(
    orgPath(org, `/absences/${encodeURIComponent(absenceId)}/messages`),
    "POST",
    { body },
    (m) => m.AbsenceModel.message,
  );
}

/** Approves, rejects or reopens an absence, with an optional message. */
export function reviewAbsence(
  org: string,
  absenceId: string,
  review: AbsenceReview,
): Promise<ChangeResponse> {
  return sendChange(
    orgPath(org, `/absences/${encodeURIComponent(absenceId)}/review`),
    "POST",
    review,
    (m) => m.AbsenceModel.review,
  );
}

export function fetchPlan(
  org: string,
  start: string,
  weeks: number,
): Promise<PlanResponse> {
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

export function fetchIntegrations(org: string): Promise<IntegrationsResponse> {
  return request(orgPath(org, "/integrations"));
}

/** Checks the credentials with the tracker and stores them; an empty token keeps the stored one. */
export function connectIntegration(
  org: string,
  provider: IssueProvider,
  input: IntegrationConnect,
): Promise<IntegrationResponse> {
  return jsonRequest(
    orgPath(org, `/integrations/${provider}`),
    "PUT",
    input,
    (m) => m.IntegrationModel.connect,
  );
}

/** Replaces the connection's webhook secret. */
export function rotateWebhookSecret(
  org: string,
  provider: IssueProvider,
): Promise<IntegrationResponse> {
  return jsonRequest(
    orgPath(org, `/integrations/${provider}/webhook-secret`),
    "POST",
  );
}

export function disconnectIntegration(
  org: string,
  provider: IssueProvider,
): Promise<DeletedResponse> {
  return jsonRequest(orgPath(org, `/integrations/${provider}`), "DELETE");
}

export function fetchTrackerIssues(
  org: string,
  projectId: string,
): Promise<TrackerIssuesResponse> {
  return request(
    orgPath(org, `/projects/${encodeURIComponent(projectId)}/issues`),
  );
}

export function importTrackerIssues(
  org: string,
  projectId: string,
  issues: string[],
): Promise<ImportedTasksResponse> {
  return jsonRequest(
    orgPath(org, `/projects/${encodeURIComponent(projectId)}/import`),
    "POST",
    { issues },
    (m) => m.ProjectModel.import,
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

export function fetchHolidaySources(
  org: string,
): Promise<HolidaySourcesResponse> {
  return request(orgPath(org, "/holidays/sources"));
}

export function fetchHolidayCountries(
  org: string,
  provider: HolidayProvider,
): Promise<HolidayCountriesResponse> {
  return request(
    orgPath(org, `/holidays/countries?${new URLSearchParams({ provider })}`),
  );
}

export function fetchHolidayRegions(
  org: string,
  provider: HolidayProvider,
  country: string,
): Promise<HolidayRegionsResponse> {
  return request(
    orgPath(
      org,
      `/holidays/regions?${new URLSearchParams({ provider, country })}`,
    ),
  );
}

export function fetchHolidaySuggestions(
  org: string,
  query: HolidaySuggestionsQuery,
): Promise<HolidaySuggestionsResponse> {
  const params = new URLSearchParams({
    provider: query.provider,
    country: query.country,
    year: String(query.year),
    ...(query.region ? { region: query.region } : {}),
  });
  return request(orgPath(org, `/holidays/suggestions?${params}`));
}

export function createHolidayCalendar(
  org: string,
  input: HolidayCalendarInput,
): Promise<HolidayCalendarCreatedResponse> {
  return jsonRequest(
    orgPath(org, "/holidays"),
    "POST",
    input,
    (m) => m.HolidaysModel.calendar,
  );
}

export function updateHolidayCalendar(
  org: string,
  calendarId: string,
  input: HolidayCalendarInput,
): Promise<StateResponse> {
  return jsonRequest(
    orgPath(org, `/holidays/${encodeURIComponent(calendarId)}`),
    "PUT",
    input,
    (m) => m.HolidaysModel.calendar,
  );
}

export function deleteHolidayCalendar(
  org: string,
  calendarId: string,
): Promise<StateResponse> {
  return jsonRequest(
    orgPath(org, `/holidays/${encodeURIComponent(calendarId)}`),
    "DELETE",
  );
}

export function saveHolidayYear(
  org: string,
  calendarId: string,
  year: number,
  input: HolidayYearInput,
): Promise<StateResponse> {
  return jsonRequest(
    orgPath(org, `/holidays/${encodeURIComponent(calendarId)}/years/${year}`),
    "PUT",
    input,
    (m) => m.HolidaysModel.year,
  );
}
