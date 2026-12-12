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

async function openPage(page: Page, name: string, heading = name) {
  await page.getByRole("link", { name, exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: heading }),
  ).toBeVisible();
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
  secret = hook.webhookSecret,
) {
  const body = JSON.stringify(payload);
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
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

function task(page: Page, project: string, name: string) {
  return page
    .getByRole("list", { name: `Tasks of ${project}` })
    .getByRole("listitem")
    .filter({ hasText: name });
}

test.beforeAll(async () => {
  await trackerCall("/_reset", {});
});

test("GitHub issues are imported as tasks and kept in step by sync and webhooks", {
  tag: "@admin",
}, async ({ page }) => {
  await signIn(page, "admin");
  await openPage(page, "Integrations");
  const form = page.getByRole("form", { name: "Connect GitHub" });
  await form.getByLabel("Access token").fill("ghp_wrong");
  await form.getByRole("button", { name: "Connect GitHub" }).click();
  await expect(page.getByRole("status").last()).toHaveText(
    "GitHub rejected the credentials.",
  );
  await form.getByLabel("Access token").fill("ghp_valid");
  await form.getByRole("button", { name: "Connect GitHub" }).click();
  await expect(page.getByRole("status").last()).toHaveText("GitHub connected.");
  const panel = page.getByRole("region", { name: "GitHub" });
  await expect(panel).toContainText("mock-bot");
  const hook = await integration(page, "github");
  await expect(panel).toContainText(`${app}${hook.webhookPath}`);
  await expect(panel).toContainText(hook.webhookSecret);
  // The token never leaves the server.
  expect(JSON.stringify(hook)).not.toContain("ghp_valid");

  await openPage(page, "Projects");
  await page.getByRole("button", { name: "New project" }).click();
  let dialog = page.getByRole("dialog", { name: "Create a project" });
  await dialog.getByLabel("Project name").fill("Pumps sync");
  await dialog.getByLabel("Issue tracker").selectOption("github");
  await dialog.getByLabel("Repository", { exact: true }).fill("acme/pumps");
  await dialog.getByRole("button", { name: "Save project" }).click();
  const project = page.getByRole("article", { name: "Pumps sync" });

  // Only open issues are offered, not pull requests or closed issues.
  await project
    .getByRole("button", { name: "Import issues from GitHub" })
    .click();
  dialog = page.getByRole("dialog", { name: "Import issues" });
  await expect(dialog.getByRole("checkbox")).toHaveCount(2);
  await expect(dialog).not.toContainText("Bump dependencies");
  await expect(dialog).not.toContainText("Old bug");
  await dialog.getByLabel("acme/pumps#1 · Leaking valve").check();
  await dialog.getByRole("button", { name: "Import 1 issue" }).click();
  await expect(page.getByRole("status").last()).toHaveText("Imported 1 issue.");
  await expect(task(page, "Pumps sync", "Leaking valve")).toContainText("open");

  // Signed webhooks update linked tasks; unsigned ones are refused.
  const closed = {
    action: "closed",
    issue: { number: 1, title: "Leaking valve", state: "closed" },
    repository: { full_name: "acme/pumps" },
  };
  expect(
    (
      await deliver(
        hook,
        { "X-GitHub-Event": "issues" },
        closed,
        "X-Hub-Signature-256",
        "not-the-secret",
      )
    ).status,
  ).toBe(403);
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
  await project.getByRole("button", { name: "Edit project" }).click();
  dialog = page.getByRole("dialog", { name: "Edit project" });
  await dialog.getByLabel("Import new issues automatically").check();
  await dialog.getByRole("button", { name: "Save project" }).click();
  await expect(project).toContainText("Auto-import");
  await project.getByRole("button", { name: "Sync with GitHub" }).click();
  await expect(page.getByRole("status").last()).toHaveText(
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
  await expect(
    task(page, "Pumps sync", "New gasket").getByRole("link", {
      name: "Open acme/pumps#5 in GitHub",
    }),
  ).toHaveAttribute("href", "https://github.com/acme/pumps/issues/5");

  // Integrations are for administrators only.
  const member = await page.context().browser()?.newPage();
  if (!member) throw new Error("No browser");
  await signIn(member, "member");
  await expect(
    member.getByRole("link", { name: "Integrations", exact: true }),
  ).toHaveCount(0);
  expect(
    await member.evaluate(() =>
      fetch("/api/orgs/playwright-org/integrations").then(
        (response) => response.status,
      ),
    ),
  ).toBe(403);
  await member.close();
});

test("time booked to a Jira issue is logged, updated and removed as a worklog", {
  tag: "@owner",
}, async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "owner");
  await openPage(admin, "Integrations");
  const form = admin.getByRole("form", { name: "Connect Jira" });
  await form.getByLabel("Jira site").fill("https://acme.atlassian.net");
  await form.getByLabel("Account email").fill("bot@example.com");
  await form.getByLabel("API token").fill("jira-token");
  await form.getByLabel("Time zone").fill("Europe/Zurich");
  await form.getByRole("button", { name: "Connect Jira" }).click();
  await expect(admin.getByRole("status").last()).toHaveText("Jira connected.");
  await expect(admin.getByRole("region", { name: "Jira" })).toContainText(
    "Mock Jira",
  );

  await openPage(admin, "Projects");
  await admin.getByRole("button", { name: "New project" }).click();
  let dialog = admin.getByRole("dialog", { name: "Create a project" });
  await dialog.getByLabel("Project name").fill("Ops desk");
  await dialog.getByLabel("Issue tracker").selectOption("jira");
  await dialog.getByLabel("Jira site").fill("https://acme.atlassian.net");
  await dialog.getByLabel("Project key").fill("OPS");
  await dialog.getByLabel("Log time in Jira").check();
  await dialog.getByRole("button", { name: "Save project" }).click();
  const project = admin.getByRole("article", { name: "Ops desk" });
  await expect(project).toContainText("Logs time in Jira");
  await project
    .getByRole("button", { name: "Import issues from Jira" })
    .click();
  dialog = admin.getByRole("dialog", { name: "Import issues" });
  await expect(dialog.getByRole("checkbox")).toHaveCount(2);
  await dialog.getByLabel("OPS-7 · Check boiler").check();
  await dialog.getByRole("button", { name: "Import 1 issue" }).click();
  await expect(task(admin, "Ops desk", "Check boiler")).toContainText(
    "In Progress",
  );

  const member = await browser.newPage();
  await signIn(member, "member");
  await member.clock.install({ time: new Date("2026-03-05T12:00:00") });
  await member.reload();
  await openPage(member, "Time tracking");
  await member.getByRole("button", { name: "Add time" }).click();
  dialog = member.getByRole("dialog", { name: "Add time" });
  await dialog.getByLabel("Start").fill("09:00");
  await dialog.getByLabel("End").fill("10:30");
  await dialog.getByLabel("Project").selectOption({
    label: "Ops desk",
  });
  await dialog.getByLabel("Task").selectOption({
    label: "OPS-7 · Check boiler",
  });
  await dialog.getByLabel("What was done (optional)").fill("Pressure test");
  await dialog.getByRole("button", { name: "Save time" }).click();
  let entry = member.getByRole("article", { name: "2026-03-05 09:00–10:30" });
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
  const [{ id }] = await worklogs();

  // Editing the entry updates the same worklog.
  await entry.getByRole("button", { name: "Edit time" }).click();
  dialog = member.getByRole("dialog", { name: "Edit time" });
  await dialog.getByLabel("End").fill("11:00");
  await dialog.getByRole("button", { name: "Save time" }).click();
  entry = member.getByRole("article", { name: "2026-03-05 09:00–11:00" });
  await expect(entry).toContainText("Logged in Jira");
  expect(await worklogs()).toMatchObject([{ id, timeSpentSeconds: 7200 }]);

  // When Jira fails, the entry says so and the next sync catches up.
  await trackerCall("/_jira/fail", { fail: true });
  await entry.getByRole("button", { name: "Edit time" }).click();
  dialog = member.getByRole("dialog", { name: "Edit time" });
  await dialog.getByLabel("Start").fill("08:30");
  await dialog.getByRole("button", { name: "Save time" }).click();
  entry = member.getByRole("article", { name: "2026-03-05 08:30–11:00" });
  await expect(entry).toContainText("Not logged in Jira");
  await expect(entry).toContainText("Jira answered with an error (500).");
  await trackerCall("/_jira/fail", { fail: false });
  await admin.reload();
  await project.getByRole("button", { name: "Sync with Jira" }).click();
  await expect(admin.getByRole("status").last()).toHaveText(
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
  await entry.getByRole("button", { name: "Remove time" }).click();
  await expect(entry).toHaveCount(0);
  await expect.poll(worklogs).toEqual([]);
});
