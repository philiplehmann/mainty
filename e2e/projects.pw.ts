import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth";

async function openPage(page: Page, name: string) {
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

async function post(page: Page, path: string, body: unknown) {
  return page.evaluate(
    async ({ path, body }) =>
      fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).then(async (response) => ({
        status: response.status,
        body: await response.json(),
      })),
    { path, body },
  );
}

test("time is booked to a project task linked to a GitHub issue", {
  tag: "@member",
}, async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "owner");
  await openPage(admin, "Projects");
  await admin.getByRole("button", { name: "New project" }).click();
  let dialog = admin.getByRole("dialog", { name: "Create a project" });
  await dialog.getByLabel("Project name").fill("Pump station");
  await dialog.getByLabel("Client (optional)").fill("City water");
  await dialog.getByLabel("Issue tracker").selectOption("github");
  await dialog.getByLabel("Repository", { exact: true }).fill("acme/pumps");
  await dialog.getByRole("button", { name: "Save project" }).click();
  const project = admin.getByRole("article", { name: "Pump station" });
  await expect(project).toContainText("GitHub acme/pumps");

  await project.getByRole("button", { name: "Add task" }).click();
  dialog = admin.getByRole("dialog", { name: "Add a task" });
  await dialog.getByLabel("Issue (optional)").fill("#12");
  await expect(dialog.getByText("Links to acme/pumps#12.")).toBeVisible();
  await dialog.getByLabel("Task name").fill("Replace seals");
  await dialog.getByRole("button", { name: "Save task" }).click();
  await expect(
    project.getByRole("link", { name: "Open acme/pumps#12 in GitHub" }),
  ).toHaveAttribute("href", "https://github.com/acme/pumps/issues/12");

  // The same issue can't be linked twice in one project.
  await project.getByRole("button", { name: "Add task" }).click();
  dialog = admin.getByRole("dialog", { name: "Add a task" });
  await dialog
    .getByLabel("Issue (optional)")
    .fill("https://github.com/acme/pumps/issues/12");
  await dialog.getByLabel("Task name").fill("Duplicate");
  await dialog.getByRole("button", { name: "Save task" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Another task in this project is already linked to this issue.",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();

  const member = await browser.newPage();
  await signIn(member, "member");
  await member.clock.install({ time: new Date("2026-03-03T10:00:00") });
  await member.reload();
  await openPage(member, "Time tracking");
  // Team members can't create projects.
  const created = await post(member, "/api/orgs/playwright-org/projects", {
    id: "member-project",
    name: "Sneaky",
    client: "",
    description: "",
    archived: false,
    issueSource: null,
  });
  expect(created.status).toBe(403);

  await member.getByLabel("Project", { exact: true }).selectOption({
    label: "Pump station · City water",
  });
  await member.getByLabel("Task", { exact: true }).selectOption({
    label: "acme/pumps#12 · Replace seals",
  });
  await member.getByRole("button", { name: "Start timer" }).click();
  await expect(
    member.getByRole("status", { name: "Timer running" }),
  ).toBeVisible();
  await member.clock.fastForward("02:00:00");
  await member.getByRole("button", { name: "Stop timer" }).click();
  const entry = member.getByRole("article", { name: "2026-03-03 10:00–12:00" });
  await expect(entry).toContainText("Pump station");
  await expect(entry).toContainText("Replace seals");
  await expect(
    entry.getByRole("link", { name: "Open acme/pumps#12 in GitHub" }),
  ).toBeVisible();
  await expect(
    member.getByRole("region", { name: "By project" }).getByRole("row", {
      name: /Pump station Replace seals acme\/pumps#12.* 2:00 h/,
    }),
  ).toBeVisible();

  // Projects with time can only be archived; archived ones take no new time.
  await admin.reload();
  admin.once("dialog", (confirm) => void confirm.accept());
  await project.getByRole("button", { name: "Delete project" }).click();
  // Errors stay on screen as an alert until dismissed.
  await expect(admin.getByRole("alert")).toHaveText(
    "This project has tracked time. Archive it instead of deleting it.",
  );
  await expect(project).toContainText("2:00 h");
  await project.getByRole("button", { name: "Edit project" }).click();
  dialog = admin.getByRole("dialog", { name: "Edit project" });
  await dialog.getByLabel("Archived").check();
  await dialog.getByRole("button", { name: "Save project" }).click();
  await expect(project).toHaveCount(0);
  await admin.getByRole("tab", { name: "Archived (1)" }).click();
  await expect(project).toContainText("Archived");

  await member.reload();
  await expect(entry).toContainText("Pump station");
  await expect(
    member
      .getByLabel("Project", { exact: true })
      .getByRole("option", { name: /Pump station/ }),
  ).toHaveCount(0);
  const started = await post(member, "/api/orgs/playwright-org/time/start", {
    date: "2026-03-04",
    time: "08:00",
    projectId: (
      await member.evaluate(() =>
        fetch("/api/orgs/playwright-org/projects").then((response) =>
          response.json(),
        ),
      )
    ).projects.find(
      (project: { name: string }) => project.name === "Pump station",
    ).id,
  });
  expect(started).toEqual({
    status: 400,
    body: { error: "This project is archived and takes no new time." },
  });
});
