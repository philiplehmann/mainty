import type { IssueDetails, IssueLink } from "../../shared/types";
import { trackerJson } from "./http";

export interface JiraCredentials {
  baseUrl: string;
  email: string;
  token: string;
}

interface JiraIssue {
  key: string;
  fields?: {
    summary?: unknown;
    status?: { name?: unknown; statusCategory?: { key?: unknown } };
  };
}

function headers(credentials: JiraCredentials): Record<string, string> {
  return {
    Authorization: `Basic ${btoa(`${credentials.email}:${credentials.token}`)}`,
  };
}

function details(issue: JiraIssue): IssueDetails | null {
  const summary = issue.fields?.summary;
  if (typeof summary !== "string") return null;
  return {
    title: summary,
    status: String(issue.fields?.status?.name ?? ""),
    closed: issue.fields?.status?.statusCategory?.key === "done",
  };
}

/**
 * Jira sites the server may call: Atlassian Cloud (`*.atlassian.net`) and the
 * hosts in `JIRA_ALLOWED_HOSTS` (comma-separated, e.g. a Data Center server).
 */
export function jiraSiteAllowed(baseUrl: string): boolean {
  const { protocol, host, hostname } = new URL(baseUrl);
  if (protocol !== "https:") return false;
  const allowed = (process.env.JIRA_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return hostname.endsWith(".atlassian.net") || allowed.includes(host);
}

/** The display name of the account behind the credentials. */
export async function jiraAccount(
  credentials: JiraCredentials,
): Promise<string> {
  const me = await trackerJson<{ displayName?: unknown }>(
    "Jira",
    `${credentials.baseUrl}/rest/api/3/myself`,
    { headers: headers(credentials) },
  );
  if (typeof me?.displayName !== "string")
    throw new Error("Jira didn't name the account.");
  return me.displayName;
}

export async function jiraIssue(
  credentials: JiraCredentials,
  key: string,
): Promise<IssueDetails> {
  const issue = await trackerJson<JiraIssue>(
    "Jira",
    `${credentials.baseUrl}/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,status`,
    { headers: headers(credentials) },
  );
  const result = details(issue);
  if (!result) throw new Error("Jira returned an issue without a summary.");
  return result;
}

/** Issues matching a JQL query, at most 100. */
async function search(
  credentials: JiraCredentials,
  jql: string,
): Promise<(IssueDetails & { issue: IssueLink })[]> {
  const result = await trackerJson<{ issues?: JiraIssue[] }>(
    "Jira",
    `${credentials.baseUrl}/rest/api/3/search/jql`,
    {
      method: "POST",
      headers: headers(credentials),
      body: { jql, fields: ["summary", "status"], maxResults: 100 },
    },
  );
  return (result?.issues ?? []).flatMap((issue) => {
    const found = details(issue);
    return found && /^[A-Z][A-Z0-9_]*-\d+$/.test(issue.key)
      ? [
          {
            ...found,
            issue: {
              provider: "jira" as const,
              key: issue.key,
              url: `${credentials.baseUrl}/browse/${issue.key}`,
            },
          },
        ]
      : [];
  });
}

/** Issues of a project that aren't done, newest first. */
export function jiraOpenIssues(credentials: JiraCredentials, project: string) {
  return search(
    credentials,
    `project = "${project}" AND statusCategory != Done ORDER BY created DESC`,
  );
}

/** Several issues by key (keys are validated by `parseIssueReference`). */
export function jiraIssuesByKey(credentials: JiraCredentials, keys: string[]) {
  return search(credentials, `key in (${keys.join(",")})`);
}

/**
 * Jira's worklog start: the entry's wall-clock time with the UTC offset the
 * time zone had then, e.g. `2026-03-05T09:00:00.000+0100`.
 */
export function jiraStarted(
  date: string,
  time: string,
  timeZone: string,
): string {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const offsetAt = (instant: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
        .formatToParts(new Date(instant))
        .map((part) => [part.type, part.value]),
    );
    const local = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
    );
    return Math.round((local - instant) / 60_000);
  };
  // The offset at the wall time itself, which may differ around DST changes.
  const offset = offsetAt(wall - offsetAt(wall) * 60_000);
  const sign = offset < 0 ? "-" : "+";
  const absolute = Math.abs(offset);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date}T${time}:00.000${sign}${pad(Math.floor(absolute / 60))}${pad(absolute % 60)}`;
}

export interface WorklogInput {
  started: string;
  timeSpentSeconds: number;
  comment: string;
}

function worklogBody(input: WorklogInput) {
  return {
    started: input.started,
    timeSpentSeconds: input.timeSpentSeconds,
    comment: {
      type: "doc",
      version: 1,
      content: [
        { type: "paragraph", content: [{ type: "text", text: input.comment }] },
      ],
    },
  };
}

/** Creates or, with an id, replaces a worklog; returns its id. */
export async function saveJiraWorklog(
  credentials: JiraCredentials,
  issueKey: string,
  worklogId: string | null,
  input: WorklogInput,
): Promise<string> {
  const base = `${credentials.baseUrl}/rest/api/3/issue/${encodeURIComponent(issueKey)}/worklog`;
  const saved = await trackerJson<{ id?: unknown }>(
    "Jira",
    worklogId
      ? `${base}/${encodeURIComponent(worklogId)}?adjustEstimate=auto`
      : `${base}?adjustEstimate=auto`,
    {
      method: worklogId ? "PUT" : "POST",
      headers: headers(credentials),
      body: worklogBody(input),
    },
  );
  if (typeof saved?.id !== "string")
    throw new Error("Jira didn't return the worklog id.");
  return saved.id;
}

export async function deleteJiraWorklog(
  credentials: JiraCredentials,
  issueKey: string,
  worklogId: string,
): Promise<void> {
  await trackerJson(
    "Jira",
    `${credentials.baseUrl}/rest/api/3/issue/${encodeURIComponent(issueKey)}/worklog/${encodeURIComponent(worklogId)}?adjustEstimate=auto`,
    { method: "DELETE", headers: headers(credentials) },
  );
}

/** A `jira:issue_*` webhook delivery, reduced to what tasks need. */
export function jiraWebhookIssue(
  payload: unknown,
): { key: string; event: string; details: IssueDetails } | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as { webhookEvent?: unknown; issue?: JiraIssue };
  if (
    typeof body.webhookEvent !== "string" ||
    typeof body.issue?.key !== "string" ||
    !/^[A-Z][A-Z0-9_]*-\d+$/.test(body.issue.key)
  )
    return null;
  const found = details(body.issue);
  if (!found) return null;
  return {
    key: body.issue.key,
    event: body.webhookEvent,
    details:
      body.webhookEvent === "jira:issue_deleted"
        ? { ...found, status: "deleted", closed: true }
        : found,
  };
}
