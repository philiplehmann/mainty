import { describe, expect, test } from "bun:test";
import { githubWebhookIssue } from "./github";
import { jiraSiteAllowed, jiraStarted, jiraWebhookIssue } from "./jira";
import {
  decryptSecret,
  encryptSecret,
  randomSecret,
  validSignature,
} from "./secrets";

process.env.INTEGRATION_SECRET ??= "unit-test-integration-secret-32-characters";

async function sign(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body),
  );
  return `sha256=${Buffer.from(signature).toString("hex")}`;
}

describe("secrets", () => {
  test("tokens round-trip and are not stored in plain text", async () => {
    const sealed = await encryptSecret("ghp_secret");
    expect(sealed).not.toContain("ghp_secret");
    expect(sealed).not.toBe(await encryptSecret("ghp_secret"));
    expect(await decryptSecret(sealed)).toBe("ghp_secret");
  });

  test("webhook signatures must match the body and secret", async () => {
    const secret = randomSecret();
    const body = '{"action":"closed"}';
    expect(await validSignature(secret, body, await sign(secret, body))).toBe(
      true,
    );
    expect(
      await validSignature(secret, `${body} `, await sign(secret, body)),
    ).toBe(false);
    expect(await validSignature(secret, body, await sign("other", body))).toBe(
      false,
    );
    expect(await validSignature(secret, body, null)).toBe(false);
    expect(await validSignature(secret, body, "sha256=zz")).toBe(false);
  });
});

describe("jiraStarted", () => {
  test("adds the time zone's offset at that date", () => {
    expect(jiraStarted("2026-03-05", "09:00", "Europe/Zurich")).toBe(
      "2026-03-05T09:00:00.000+0100",
    );
    expect(jiraStarted("2026-07-05", "09:00", "Europe/Zurich")).toBe(
      "2026-07-05T09:00:00.000+0200",
    );
    expect(jiraStarted("2026-07-05", "23:30", "America/New_York")).toBe(
      "2026-07-05T23:30:00.000-0400",
    );
    expect(jiraStarted("2026-01-05", "08:15", "Asia/Kolkata")).toBe(
      "2026-01-05T08:15:00.000+0530",
    );
    expect(jiraStarted("2026-01-05", "08:15", "UTC")).toBe(
      "2026-01-05T08:15:00.000+0000",
    );
  });
});

describe("jiraSiteAllowed", () => {
  test("allows Atlassian Cloud and listed hosts over HTTPS only", () => {
    expect(jiraSiteAllowed("https://acme.atlassian.net")).toBe(true);
    expect(jiraSiteAllowed("http://acme.atlassian.net")).toBe(false);
    expect(jiraSiteAllowed("https://atlassian.net.evil.example")).toBe(false);
    expect(jiraSiteAllowed("https://169.254.169.254")).toBe(false);
    process.env.JIRA_ALLOWED_HOSTS = "jira.internal.example";
    expect(jiraSiteAllowed("https://jira.internal.example")).toBe(true);
    delete process.env.JIRA_ALLOWED_HOSTS;
  });
});

describe("webhook payloads", () => {
  test("GitHub issue events", () => {
    expect(
      githubWebhookIssue({
        action: "closed",
        issue: { number: 3, title: "Leak", state: "closed" },
        repository: { full_name: "acme/pumps" },
      }),
    ).toEqual({
      key: "acme/pumps#3",
      action: "closed",
      details: { title: "Leak", status: "closed", closed: true },
    });
    expect(githubWebhookIssue({ zen: "ping" })).toBeNull();
  });

  test("Jira issue events", () => {
    const issue = {
      key: "OPS-7",
      fields: {
        summary: "Check boiler",
        status: {
          name: "In Progress",
          statusCategory: { key: "indeterminate" },
        },
      },
    };
    expect(
      jiraWebhookIssue({ webhookEvent: "jira:issue_updated", issue }),
    ).toEqual({
      key: "OPS-7",
      event: "jira:issue_updated",
      details: { title: "Check boiler", status: "In Progress", closed: false },
    });
    expect(
      jiraWebhookIssue({ webhookEvent: "jira:issue_deleted", issue })?.details,
    ).toEqual({ title: "Check boiler", status: "deleted", closed: true });
    expect(
      jiraWebhookIssue({
        webhookEvent: "jira:issue_updated",
        issue: { ...issue, key: "ops-7) OR (1=1" },
      }),
    ).toBeNull();
  });
});
