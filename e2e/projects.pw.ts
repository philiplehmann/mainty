import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth";

async function openPage(page: Page, name: string) {
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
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
});

test("the project form explains bad input next to each field", {
  tag: "@owner",
}, async ({ page }) => {
  await signIn(page, "owner");
  await openPage(page, "Projects");
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "Create a project" });
  const name = dialog.getByLabel("Project name");

  // Leaving a field empty explains it once the user moves on.
  await name.focus();
  await name.blur();
  await expect(dialog.getByText("The name is required.")).toBeVisible();
  await expect(name).toHaveAttribute("aria-invalid", "true");

  // Submitting shows every problem, including fields not visited yet.
  await dialog.getByLabel("Issue tracker").selectOption("jira");
  await dialog.getByRole("button", { name: "Save project" }).click();
  await expect(dialog.getByText("The Jira site is required.")).toBeVisible();
  await expect(dialog.getByText("The project is required.")).toBeVisible();

  await dialog.getByLabel("Jira site").fill("not a url");
  await expect(
    dialog.getByText(
      "Enter the site's address, like https://your-site.atlassian.net.",
    ),
  ).toBeVisible();

  // Fixing a field clears its error; the dialog saves once all are valid.
  await name.fill("Checked project");
  await expect(dialog.getByText("The name is required.")).toBeHidden();
  await expect(name).not.toHaveAttribute("aria-invalid");
  await dialog.getByLabel("Jira site").fill("https://acme.atlassian.net");
  await dialog.getByLabel("Project key").fill("VAL");
  await dialog.getByRole("button", { name: "Save project" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("article", { name: "Checked project" }),
  ).toContainText("Jira VAL");
});
