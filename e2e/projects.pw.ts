import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth";

async function openPage(page: Page, nav: string, title: string) {
  await page.getByTestId(nav).click();
  await expect(page.getByTestId("page-title")).toHaveText(title);
}

test("time is booked to a project task linked to a GitHub issue", {
  tag: "@member",
}, async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "owner");
  await openPage(admin, "nav-projects", "Projects");
  await admin.getByTestId("project-new").click();
  let dialog = admin.getByTestId("project-dialog");
  await dialog.getByTestId("project-form-name-input").fill("Pump station");
  await dialog.getByTestId("project-form-client-input").fill("City water");
  await dialog
    .getByTestId("project-form-provider-input")
    .selectOption("github");
  await dialog
    .getByTestId("project-form-issue-project-input")
    .fill("acme/pumps");
  await dialog.getByTestId("project-form-save").click();
  const project = admin.getByTestId("project-card-Pump station");
  await expect(project).toContainText("GitHub acme/pumps");

  await project.getByTestId("project-add-task").click();
  dialog = admin.getByTestId("task-dialog");
  await dialog.getByTestId("task-form-issue-input").fill("#12");
  await expect(dialog.getByTestId("task-form-issue-hint")).toHaveText(
    "Links to acme/pumps#12.",
  );
  await dialog.getByTestId("task-form-name-input").fill("Replace seals");
  await dialog.getByTestId("task-form-save").click();
  await expect(project.getByTestId("project-task-issue")).toHaveAttribute(
    "href",
    "https://github.com/acme/pumps/issues/12",
  );

  // The same issue can't be linked twice in one project.
  await project.getByTestId("project-add-task").click();
  dialog = admin.getByTestId("task-dialog");
  await dialog
    .getByTestId("task-form-issue-input")
    .fill("https://github.com/acme/pumps/issues/12");
  await dialog.getByTestId("task-form-name-input").fill("Duplicate");
  await dialog.getByTestId("task-form-save").click();
  await expect(dialog.getByTestId("task-form-error")).toHaveText(
    "Another task in this project is already linked to this issue.",
  );
  await dialog.getByTestId("task-form-cancel").click();

  const member = await browser.newPage();
  await signIn(member, "member");
  await member.clock.install({ time: new Date("2026-03-03T10:00:00") });
  await member.reload();
  await openPage(member, "nav-time", "Time tracking");

  await member.getByTestId("timer-project").selectOption({
    label: "Pump station · City water",
  });
  await member.getByTestId("timer-task").selectOption({
    label: "acme/pumps#12 · Replace seals",
  });
  await member.getByTestId("timer-start").click();
  await expect(member.getByTestId("timer-running")).toBeVisible();
  await member.clock.fastForward("02:00:00");
  await member.getByTestId("timer-stop").click();
  const entry = member.getByTestId("time-entry-2026-03-03-10:00");
  await expect(entry).toContainText("10:00–12:00");
  await expect(entry).toContainText("Pump station");
  await expect(entry).toContainText("Replace seals");
  await expect(entry.getByTestId("booking-issue")).toBeVisible();
  await expect(
    member
      .getByTestId("time-by-project")
      .getByTestId("time-by-project-Pump station/Replace seals"),
  ).toHaveText(/Pump station\s*Replace seals\s*acme\/pumps#12.*2:00 h/);

  // Projects with time can only be archived; archived ones take no new time.
  await admin.reload();
  admin.once("dialog", (confirm) => void confirm.accept());
  await project.getByTestId("project-delete").click();
  // Errors stay on screen as an alert until dismissed.
  await expect(admin.getByTestId("toast-error")).toHaveText(
    "This project has tracked time. Archive it instead of deleting it.",
  );
  await expect(project).toContainText("2:00 h");
  await project.getByTestId("project-edit").click();
  dialog = admin.getByTestId("project-dialog");
  await expect(dialog).toHaveAccessibleName("Edit project");
  await dialog.getByTestId("project-form-archived").check();
  await dialog.getByTestId("project-form-save").click();
  await expect(project).toHaveCount(0);
  const archivedTab = admin.getByTestId("projects-show-archived");
  await expect(archivedTab).toHaveText("Archived (1)");
  await archivedTab.click();
  await expect(project).toContainText("Archived");

  await member.reload();
  await expect(entry).toContainText("Pump station");
  await expect(member.getByTestId("timer-project")).not.toContainText(
    "Pump station",
  );
});

test("the project form explains bad input next to each field", {
  tag: "@owner",
}, async ({ page }) => {
  await signIn(page, "owner");
  await openPage(page, "nav-projects", "Projects");
  await page.getByTestId("project-new").click();
  const dialog = page.getByTestId("project-dialog");
  const name = dialog.getByTestId("project-form-name-input");
  const nameError = dialog.getByTestId("project-form-name-error");

  // Leaving a field empty explains it once the user moves on.
  await name.focus();
  await name.blur();
  await expect(nameError).toHaveText("The name is required.");
  await expect(name).toHaveAttribute("aria-invalid", "true");

  // Submitting shows every problem, including fields not visited yet.
  await dialog.getByTestId("project-form-provider-input").selectOption("jira");
  await dialog.getByTestId("project-form-save").click();
  const site = dialog.getByTestId("project-form-issue-base-url-input");
  const siteError = dialog.getByTestId("project-form-issue-base-url-error");
  await expect(siteError).toHaveText("The Jira site is required.");
  await expect(
    dialog.getByTestId("project-form-issue-project-error"),
  ).toHaveText("The project is required.");

  await site.fill("not a url");
  await expect(siteError).toHaveText(
    "Enter the site's address, like https://your-site.atlassian.net.",
  );

  // Fixing a field clears its error; the dialog saves once all are valid.
  await name.fill("Checked project");
  await expect(nameError).toBeHidden();
  await expect(name).not.toHaveAttribute("aria-invalid");
  await site.fill("https://acme.atlassian.net");
  await dialog.getByTestId("project-form-issue-project-input").fill("VAL");
  await dialog.getByTestId("project-form-save").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("project-card-Checked project")).toContainText(
    "Jira VAL",
  );
});
