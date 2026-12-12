import { describe, expect, test } from "bun:test";
import {
  githubIssueLink,
  issueSourceError,
  JIRA_ISSUE_KEY,
  jiraIssueLink,
  normalizeJiraBaseUrl,
  parseIssueReference,
} from "./issues";
import type { IssueSource } from "./types";

const github: IssueSource = {
  provider: "github",
  project: "acme/app",
  baseUrl: null,
};
const jira: IssueSource = {
  provider: "jira",
  project: "OPS",
  baseUrl: "https://acme.atlassian.net",
};

describe("parseIssueReference", () => {
  test("reads GitHub issue and pull request URLs", () => {
    expect(
      parseIssueReference("https://github.com/acme/app/issues/12", null),
    ).toEqual({
      provider: "github",
      key: "acme/app#12",
      url: "https://github.com/acme/app/issues/12",
    });
    expect(
      parseIssueReference(
        "https://github.com/acme/app/pull/7/files#diff-1",
        jira,
      )?.key,
    ).toBe("acme/app#7");
  });

  test("reads owner/repo#number anywhere and #number with a GitHub source", () => {
    expect(parseIssueReference("other/lib#3", jira)?.key).toBe("other/lib#3");
    expect(parseIssueReference("#42", github)?.key).toBe("acme/app#42");
    expect(parseIssueReference("42", github)?.url).toBe(
      "https://github.com/acme/app/issues/42",
    );
    expect(parseIssueReference("#42", null)).toBeNull();
  });

  test("reads Jira URLs and keys", () => {
    expect(
      parseIssueReference(
        "https://Acme.atlassian.net/browse/ops-9?focusedCommentId=1",
        null,
      ),
    ).toEqual({
      provider: "jira",
      key: "OPS-9",
      url: "https://acme.atlassian.net/browse/OPS-9",
    });
    expect(parseIssueReference("ops-9", jira)?.url).toBe(
      "https://acme.atlassian.net/browse/OPS-9",
    );
    expect(parseIssueReference("9", jira)?.key).toBe("OPS-9");
    expect(parseIssueReference("OPS-9", github)).toBeNull();
  });

  test("rejects anything else", () => {
    for (const input of [
      "",
      "http://github.com/acme/app/issues/1",
      "https://github.com/acme/../issues/1",
      "https://github.com/acme/app/issues/0",
      "https://localhost/browse/OPS-1",
      "javascript:alert(1)",
      "fix the pump",
    ])
      expect(parseIssueReference(input, github)).toBeNull();
  });
});

describe("issueSourceError", () => {
  test("accepts well-formed sources", () => {
    expect(issueSourceError(github)).toBeNull();
    expect(issueSourceError(jira)).toBeNull();
  });

  test("explains malformed sources", () => {
    expect(issueSourceError({ ...github, project: "acme" })).toContain(
      "owner/name",
    );
    expect(issueSourceError({ ...jira, project: "ops" })).toContain("capitals");
    expect(
      issueSourceError({ ...jira, baseUrl: "http://acme.atlassian.net" }),
    ).toContain("https://");
  });
});

describe("issue link helpers", () => {
  test("build GitHub and Jira links", () => {
    expect(githubIssueLink("acme/app", 12)).toEqual({
      provider: "github",
      key: "acme/app#12",
      url: "https://github.com/acme/app/issues/12",
    });
    expect(jiraIssueLink("https://x.atlassian.net", "OPS-3")).toEqual({
      provider: "jira",
      key: "OPS-3",
      url: "https://x.atlassian.net/browse/OPS-3",
    });
  });

  test("Jira keys and site addresses", () => {
    expect(JIRA_ISSUE_KEY.test("OPS-12")).toBe(true);
    expect(JIRA_ISSUE_KEY.test("OPS-0")).toBe(false);
    expect(normalizeJiraBaseUrl(" https://X.atlassian.net// ")).toBe(
      "https://x.atlassian.net",
    );
    expect(normalizeJiraBaseUrl(null)).toBe("");
  });
});
