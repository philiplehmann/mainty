import { createHmac } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth";

/** The fake GitHub and Jira (e2e/tracker-mock.ts). */
const tracker = "http://127.0.0.1:24000";
const app = "http://localhost:3100";

async function trackerCall(path: string, body?: unknown) {
  const response = await fetch(`${tracker}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.json();
}

async function worklogs(): Promise<
  {
    id: string;
    issue: string;
    started: string;
    timeSpentSeconds: number;
    comment: string;
  }[]
> {
  return (await trackerCall("/_state")).worklogs;
}

/** Opens a page from the sidebar, e.g. `nav-projects`, and waits for its title. */
async function openPage(page: Page, nav: string, title: string) {
  await page.getByTestId(nav).click();
  await expect(page.getByTestId("page-title")).toHaveText(title);
}

async function integration(page: Page, provider: "github" | "jira") {
  const { integrations } = await page.evaluate(() =>
    fetch("/api/orgs/playwright-org/integrations").then((response) =>
      response.json(),
    ),
  );
  return integrations.find(
    (candidate: { provider: string }) => candidate.provider === provider,
  ) as { webhookPath: string; webhookSecret: string };
}

/** Delivers a webhook the way GitHub or Jira signs it. */
async function deliver(
  hook: { webhookPath: string; webhookSecret: string },
  headers: Record<string, string>,
  payload: unknown,
  signatureHeader: string,
) {
  const body = JSON.stringify(payload);
  const signature = `sha256=${createHmac("sha256", hook.webhookSecret).update(body).digest("hex")}`;
  const response = await fetch(`${app}${hook.webhookPath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [signatureHeader]: signature,
      ...headers,
    },
    body,
  });
  return { status: response.status, body: await response.json() };
}

/** A task in a project's card; both are keyed by name. */
function task(page: Page, project: string, name: string) {
  return page
    .getByTestId(`project-card-${project}`)
    .getByTestId(`project-task-${name}`);
}

test.beforeAll(async () => {
  await trackerCall("/_reset", {});
});

test("GitHub issues are imported as tasks and kept in step by sync and webhooks", {
  tag: "@admin",
}, async ({ page }) => {
  await signIn(page, "admin");
  await openPage(page, "nav-integrations", "Integrations");
  const panel = page.getByTestId("integration-github");
  const connect = panel.getByTestId("integration-github-connect");
  await expect(connect).toHaveText("Connect GitHub");
  await panel.getByTestId("integration-github-token-input").fill("ghp_wrong");
  await connect.click();
  await expect(panel.getByTestId("integration-github-form-error")).toHaveText(
    "GitHub rejected the credentials.",
  );
  await panel.getByTestId("integration-github-token-input").fill("ghp_valid");
  await connect.click();
  await expect(page.getByTestId("toast")).toHaveText("GitHub connected.");
  await expect(panel).toContainText("mock-bot");
  const hook = await integration(page, "github");
  await expect(panel).toContainText(`${app}${hook.webhookPath}`);
  await expect(panel).toContainText(hook.webhookSecret);
  // The token never leaves the server.
  expect(JSON.stringify(hook)).not.toContain("ghp_valid");

  await openPage(page, "nav-projects", "Projects");
  await page.getByTestId("project-new").click();
  let dialog = page.getByTestId("project-dialog");
  await dialog.getByTestId("project-form-name-input").fill("Pumps sync");
  await dialog
    .getByTestId("project-form-provider-input")
    .selectOption("github");
  await dialog
    .getByTestId("project-form-issue-project-input")
    .fill("acme/pumps");
  await dialog.getByTestId("project-form-save").click();
  const project = page.getByTestId("project-card-Pumps sync");

  // Only open issues are offered, not pull requests or closed issues.
  await expect(project.getByTestId("project-import")).toHaveAttribute(
    "aria-label",
    "Import issues from GitHub",
  );
  await project.getByTestId("project-import").click();
  dialog = page.getByTestId("project-import-dialog");
  await expect(dialog.getByTestId(/^project-import-issue-/)).toHaveCount(2);
  await expect(dialog).not.toContainText("Bump dependencies");
  await expect(dialog).not.toContainText("Old bug");
  await expect(dialog).toContainText("acme/pumps#1 · Leaking valve");
  await dialog.getByTestId("project-import-issue-acme/pumps#1").check();
  await expect(dialog.getByTestId("project-import-submit")).toHaveText(
    "Import 1 issue",
  );
  await dialog.getByTestId("project-import-submit").click();
  await expect(page.getByTestId("toast")).toHaveText("Imported 1 issue.");
  await expect(task(page, "Pumps sync", "Leaking valve")).toContainText("open");

  // Signed webhooks update linked tasks.
  const closed = {
    action: "closed",
    issue: { number: 1, title: "Leaking valve", state: "closed" },
    repository: { full_name: "acme/pumps" },
  };
  await trackerCall("/_github/issues/1", {
    title: "Leaking valve",
    state: "closed",
  });
  expect(
    await deliver(
      hook,
      { "X-GitHub-Event": "issues" },
      closed,
      "X-Hub-Signature-256",
    ),
  ).toEqual({ status: 200, body: { ok: true, updated: 1, created: 0 } });
  await page.reload();
  await expect(task(page, "Pumps sync", "Leaking valve")).toContainText("Done");

  // With automatic import, sync adds the other open issue…
  await project.getByTestId("project-edit").click();
  dialog = page.getByTestId("project-dialog");
  await expect(dialog).toHaveAccessibleName("Edit project");
  await dialog.getByTestId("project-form-auto-import").check();
  await dialog.getByTestId("project-form-save").click();
  await expect(project).toContainText("Auto-import");
  await expect(project.getByTestId("project-sync")).toHaveAttribute(
    "aria-label",
    "Sync with GitHub",
  );
  await project.getByTestId("project-sync").click();
  await expect(page.getByTestId("toast")).toHaveText(
    "Synced: 1 imported, 0 updated.",
  );
  await expect(task(page, "Pumps sync", "Noisy motor")).toBeVisible();

  // …and so does a webhook for a new issue.
  await trackerCall("/_github/issues/5", {
    title: "New gasket",
    state: "open",
  });
  expect(
    (
      await deliver(
        hook,
        { "X-GitHub-Event": "issues" },
        {
          action: "opened",
          issue: { number: 5, title: "New gasket", state: "open" },
          repository: { full_name: "acme/pumps" },
        },
        "X-Hub-Signature-256",
      )
    ).body,
  ).toEqual({ ok: true, updated: 0, created: 1 });
  await page.reload();
  const issueLink = task(page, "Pumps sync", "New gasket").getByTestId(
    "project-task-issue",
  );
  await expect(issueLink).toHaveAttribute(
    "aria-label",
    "Open acme/pumps#5 in GitHub",
  );
  await expect(issueLink).toHaveAttribute(
    "href",
    "https://github.com/acme/pumps/issues/5",
  );

  // Integrations are for administrators only.
  const member = await page.context().browser()?.newPage();
  if (!member) throw new Error("No browser");
  await signIn(member, "member");
  await expect(member.getByTestId("nav-integrations")).toHaveCount(0);
  await member.close();
});

test("time booked to a Jira issue is logged, updated and removed as a worklog", {
  tag: "@owner",
}, async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "owner");
  await openPage(admin, "nav-integrations", "Integrations");
  const jira = admin.getByTestId("integration-jira");
  await jira
    .getByTestId("integration-jira-base-url-input")
    .fill("https://acme.atlassian.net");
  await jira
    .getByTestId("integration-jira-email-input")
    .fill("bot@example.com");
  await jira.getByTestId("integration-jira-token-input").fill("jira-token");
  await jira
    .getByTestId("integration-jira-time-zone-input")
    .fill("Europe/Zurich");
  await expect(jira.getByTestId("integration-jira-connect")).toHaveText(
    "Connect Jira",
  );
  await jira.getByTestId("integration-jira-connect").click();
  await expect(admin.getByTestId("toast")).toHaveText("Jira connected.");
  await expect(jira).toContainText("Mock Jira");

  await openPage(admin, "nav-projects", "Projects");
  await admin.getByTestId("project-new").click();
  let dialog = admin.getByTestId("project-dialog");
  await dialog.getByTestId("project-form-name-input").fill("Ops desk");
  await dialog.getByTestId("project-form-provider-input").selectOption("jira");
  await dialog
    .getByTestId("project-form-issue-base-url-input")
    .fill("https://acme.atlassian.net");
  await dialog.getByTestId("project-form-issue-project-input").fill("OPS");
  await dialog.getByTestId("project-form-log-work").check();
  await dialog.getByTestId("project-form-save").click();
  const project = admin.getByTestId("project-card-Ops desk");
  await expect(project).toContainText("Logs time in Jira");
  await expect(project.getByTestId("project-import")).toHaveAttribute(
    "aria-label",
    "Import issues from Jira",
  );
  await project.getByTestId("project-import").click();
  dialog = admin.getByTestId("project-import-dialog");
  await expect(dialog.getByTestId(/^project-import-issue-/)).toHaveCount(2);
  await expect(dialog).toContainText("OPS-7 · Check boiler");
  await dialog.getByTestId("project-import-issue-OPS-7").check();
  await expect(dialog.getByTestId("project-import-submit")).toHaveText(
    "Import 1 issue",
  );
  await dialog.getByTestId("project-import-submit").click();
  await expect(task(admin, "Ops desk", "Check boiler")).toContainText(
    "In Progress",
  );

  const member = await browser.newPage();
  await signIn(member, "member");
  await member.clock.install({ time: new Date("2026-03-05T12:00:00") });
  await member.reload();
  await openPage(member, "nav-time", "Time tracking");
  await member.getByTestId("time-add").click();
  dialog = member.getByTestId("time-add-dialog");
  await dialog.getByTestId("time-entry-start-input").fill("09:00");
  await dialog.getByTestId("time-entry-end-input").fill("10:30");
  await dialog.getByTestId("time-entry-project").selectOption({
    label: "Ops desk",
  });
  await dialog.getByTestId("time-entry-task").selectOption({
    label: "OPS-7 · Check boiler",
  });
  await dialog.getByTestId("time-entry-comment-input").fill("Pressure test");
  await dialog.getByTestId("time-entry-save").click();
  // Entries are keyed by date and start time.
  let entry = member.getByTestId("time-entry-2026-03-05-09:00");
  await expect(entry).toContainText("09:00–10:30");
  await expect(entry).toContainText("Logged in Jira · OPS-7");
  // Jira gets the local start time with the connection's time zone offset.
  expect(await worklogs()).toEqual([
    {
      id: expect.any(String),
      issue: "OPS-7",
      started: "2026-03-05T09:00:00.000+0100",
      timeSpentSeconds: 5400,
      comment: "Playwright Member: Pressure test (Mainty)",
    },
  ]);
  const [worklog] = await worklogs();
  if (!worklog) throw new Error("Expected the entry's worklog.");
  const { id } = worklog;

  // Editing the entry updates the same worklog.
  await entry.getByTestId("time-entry-edit").click();
  dialog = member.getByTestId("time-edit-dialog");
  await dialog.getByTestId("time-entry-end-input").fill("11:00");
  await dialog.getByTestId("time-entry-save").click();
  await expect(entry).toContainText("09:00–11:00");
  await expect(entry).toContainText("Logged in Jira");
  expect(await worklogs()).toMatchObject([{ id, timeSpentSeconds: 7200 }]);

  // When Jira fails, the entry says so and the next sync catches up.
  await trackerCall("/_jira/fail", { fail: true });
  await entry.getByTestId("time-entry-edit").click();
  dialog = member.getByTestId("time-edit-dialog");
  await dialog.getByTestId("time-entry-start-input").fill("08:30");
  await dialog.getByTestId("time-entry-save").click();
  entry = member.getByTestId("time-entry-2026-03-05-08:30");
  await expect(entry).toContainText("08:30–11:00");
  await expect(entry).toContainText("Not logged in Jira");
  await expect(entry).toContainText("Jira answered with an error (500).");
  await trackerCall("/_jira/fail", { fail: false });
  await admin.reload();
  await expect(project.getByTestId("project-sync")).toHaveAttribute(
    "aria-label",
    "Sync with Jira",
  );
  await project.getByTestId("project-sync").click();
  await expect(admin.getByTestId("toast")).toHaveText(
    "Synced: 0 imported, 0 updated, 1 worklogs logged.",
  );
  await member.reload();
  await expect(entry).toContainText("Logged in Jira · OPS-7");
  expect(await worklogs()).toMatchObject([
    {
      id,
      started: "2026-03-05T08:30:00.000+0100",
      timeSpentSeconds: 9000,
    },
  ]);

  // Jira webhooks update the task.
  const hook = await integration(admin, "jira");
  expect(
    await deliver(
      hook,
      {},
      {
        webhookEvent: "jira:issue_updated",
        issue: {
          key: "OPS-7",
          fields: {
            summary: "Check boiler pressure",
            status: { name: "Done", statusCategory: { key: "done" } },
          },
        },
      },
      "X-Hub-Signature",
    ),
  ).toEqual({ status: 200, body: { ok: true, updated: 1, created: 0 } });
  await admin.reload();
  await expect(task(admin, "Ops desk", "Check boiler pressure")).toContainText(
    "Done",
  );

  // Removing the entry removes the worklog.
  member.once("dialog", (confirm) => void confirm.accept());
  await entry.getByTestId("time-entry-remove").click();
  await expect(entry).toHaveCount(0);
  await expect.poll(worklogs).toEqual([]);
});
