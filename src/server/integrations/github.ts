import type { IssueDetails, IssueLink } from "../../shared/types";
import { trackerJson } from "./http";

const API = "https://api.github.com";

interface GithubIssue {
  number: number;
  title: string;
  state: string;
  html_url: string;
  pull_request?: unknown;
}

function headers(token: string | null): Record<string, string> {
  return {
    Accept: "application/vnd.github+json",
    "User-Agent": "mainty",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function details(issue: GithubIssue): IssueDetails {
  return {
    title: issue.title,
    status: issue.state,
    closed: issue.state === "closed",
  };
}

/** The login the token belongs to. */
export async function githubAccount(token: string): Promise<string> {
  const user = await trackerJson<{ login?: unknown }>("GitHub", `${API}/user`, {
    headers: headers(token),
  });
  if (typeof user?.login !== "string")
    throw new Error("GitHub didn't name the account.");
  return user.login;
}

/** `key` is `owner/repo#number`; a token is only needed for private repositories. */
export async function githubIssue(
  token: string | null,
  key: string,
): Promise<IssueDetails> {
  const [repository, number] = key.split("#");
  return details(
    await trackerJson<GithubIssue>(
      "GitHub",
      `${API}/repos/${repository}/issues/${number}`,
      { headers: headers(token) },
    ),
  );
}

/** Open issues (not pull requests) of a repository, newest first; at most 100. */
export async function githubOpenIssues(
  token: string | null,
  repository: string,
): Promise<(IssueDetails & { issue: IssueLink })[]> {
  const issues = await trackerJson<GithubIssue[]>(
    "GitHub",
    `${API}/repos/${repository}/issues?state=open&per_page=100&sort=created&direction=desc`,
    { headers: headers(token) },
  );
  return (issues ?? [])
    .filter((issue) => !issue.pull_request)
    .map((issue) => ({
      ...details(issue),
      issue: {
        provider: "github",
        key: `${repository}#${issue.number}`,
        url: `https://github.com/${repository}/issues/${issue.number}`,
      },
    }));
}

/** An `issues` webhook delivery, reduced to what tasks need. */
export function githubWebhookIssue(
  payload: unknown,
): { key: string; action: string; details: IssueDetails } | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as {
    action?: unknown;
    issue?: Partial<GithubIssue>;
    repository?: { full_name?: unknown };
  };
  const repository = body.repository?.full_name;
  const issue = body.issue;
  if (
    typeof body.action !== "string" ||
    typeof repository !== "string" ||
    typeof issue?.number !== "number" ||
    typeof issue.title !== "string" ||
    typeof issue.state !== "string"
  )
    return null;
  return {
    key: `${repository}#${issue.number}`,
    action: body.action,
    details:
      body.action === "deleted"
        ? { title: issue.title, status: "deleted", closed: true }
        : details(issue as GithubIssue),
  };
}
