import type { IssueLink, IssueProvider, IssueSource } from "./types";

const githubName = /^(?!\.+$)[A-Za-z0-9_.-]{1,100}$/;
const jiraProjectKey = /^[A-Z][A-Z0-9_]{0,19}$/;
const origin = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d{1,5})?$/;

/** A Jira issue key such as `OPS-12`. */
export const JIRA_ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,19}-[1-9]\d{0,9}$/;

export const providerLabels: Record<IssueProvider, string> = {
  github: "GitHub",
  jira: "Jira",
};

/** A Jira site as typed: trimmed, lowercase, without trailing slashes. */
export function normalizeJiraBaseUrl(value: string | null): string {
  return (value ?? "").trim().replace(/\/+$/, "").toLowerCase();
}

/** The link to a GitHub issue; `repository` is `owner/name`. */
export function githubIssueLink(
  repository: string,
  number: string | number,
): IssueLink {
  return {
    provider: "github",
    key: `${repository}#${number}`,
    // GitHub redirects /issues/N to /pull/N for pull requests.
    url: `https://github.com/${repository}/issues/${number}`,
  };
}

export function jiraIssueLink(baseUrl: string, key: string): IssueLink {
  return { provider: "jira", key, url: `${baseUrl}/browse/${key}` };
}

function githubRepository(owner: string, repo: string): string | null {
  return githubName.test(owner) && githubName.test(repo)
    ? `${owner}/${repo}`
    : null;
}

function githubIssue(repository: string, number: string): IssueLink | null {
  return /^[1-9]\d{0,9}$/.test(number)
    ? githubIssueLink(repository, number)
    : null;
}

/** Why an issue source is invalid, or null when it is fine. */
export function issueSourceError(source: IssueSource): string | null {
  if (source.provider === "github") {
    const [owner = "", repo = "", ...rest] = source.project.split("/");
    if (rest.length || !githubRepository(owner, repo))
      return "Enter the GitHub repository as owner/name.";
    if (source.baseUrl !== null)
      return "GitHub repositories don't take a site address.";
    return null;
  }
  if (!jiraProjectKey.test(source.project))
    return "Enter the Jira project key in capitals, e.g. OPS.";
  if (!source.baseUrl || !origin.test(source.baseUrl))
    return "Enter the Jira site as https://your-site.atlassian.net.";
  return null;
}

/**
 * Reads an issue reference: a GitHub or Jira issue URL, `owner/repo#12`, or —
 * when the project has an issue source — just `#12`, `12` or `OPS-12`.
 * Returns null when the input isn't a recognizable issue.
 */
export function parseIssueReference(
  input: string,
  source: IssueSource | null,
): IssueLink | null {
  const value = input.trim();
  if (!value) return null;

  const githubUrl = value.match(
    /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/(?:issues|pull)\/(\d+)(?:[/?#]\S*)?$/,
  );
  if (githubUrl) {
    const repository = githubRepository(githubUrl[1], githubUrl[2]);
    return repository ? githubIssue(repository, githubUrl[3]) : null;
  }
  const jiraUrl = value.match(
    /^(https:\/\/[^/\s?#]+)(?:\/[^\s?#]*)?\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)(?:[/?#]\S*)?$/,
  );
  if (jiraUrl) {
    const base = jiraUrl[1].toLowerCase();
    return origin.test(base)
      ? jiraIssueLink(base, jiraUrl[2].toUpperCase())
      : null;
  }
  const qualified = value.match(/^([^/\s#]+)\/([^/\s#]+)#(\d+)$/);
  if (qualified) {
    const repository = githubRepository(qualified[1], qualified[2]);
    return repository ? githubIssue(repository, qualified[3]) : null;
  }
  if (!source) return null;

  if (source.provider === "github") {
    const number = value.match(/^#?(\d+)$/);
    return number ? githubIssue(source.project, number[1]) : null;
  }
  if (!source.baseUrl) return null;
  const number = value.match(/^#?(\d+)$/);
  if (number && /^[1-9]\d{0,9}$/.test(number[1]))
    return jiraIssueLink(source.baseUrl, `${source.project}-${number[1]}`);
  const key = value.toUpperCase();
  return JIRA_ISSUE_KEY.test(key) ? jiraIssueLink(source.baseUrl, key) : null;
}
