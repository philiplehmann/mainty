import { expect, type Page, test } from "@playwright/test";
import { accounts, signIn } from "./auth";

const org = "/o/playwright-org";

/** Clicks a sidebar entry (`nav-<link>`) and checks the page it opens. */
async function navigate(page: Page, link: string, heading: string) {
  await page.getByTestId(`nav-${link}`).click();
  await expect(page.getByTestId("page-title")).toHaveText(heading);
  await expect(page.getByTestId(`nav-${link}`)).toHaveAttribute(
    "aria-current",
    "page",
  );
}

for (const role of ["owner", "admin"] as const)
  test(`the ${role} reaches every page from the sidebar`, {
    tag: `@${role}`,
  }, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await signIn(page, role);
    for (const [link, heading] of [
      ["tasks", "Tasks & groups"],
      ["members", "Members"],
      ["teams", "Teams"],
      ["absences", "Absence requests"],
      ["time", "Time tracking"],
      ["expenses", "Expenses"],
      ["audit", "Audit log"],
      ["settings", "Organization"],
      ["plan", "Maintenance plan"],
    ] as const)
      await navigate(page, link, heading);

    // "My profile" opens the viewer's own member page on its first tab.
    await page.getByTestId("nav-my-profile").click();
    await page.waitForURL(`**${org}/members/${accounts[role].memberId}`);
    await expect(page.getByTestId("page-title")).toHaveText(
      accounts[role].name,
    );
    await expect(page.getByTestId("member-tab-profile")).toHaveAttribute(
      "aria-current",
      "page",
    );
    // The calendar subscription is only offered on your own page.
    await expect(page.getByTestId("calendar-link-url")).toBeVisible();
    expect(errors).toEqual([]);
  });

test("team members don't see or reach administration pages", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await expect(page.getByTestId("nav-audit")).toHaveCount(0);
  await expect(page.getByTestId("nav-settings")).toHaveCount(0);
  // Team members get their own absences instead of the requests.
  await expect(page.getByTestId("nav-absences")).toContainText("My absences");

  for (const path of ["audit", "settings"]) {
    await page.goto(`${org}/${path}`);
    await expect(page.getByTestId("page-title")).toHaveText("Maintenance plan");
  }
  // The absences page sends team members to their own absences.
  await page.goto(`${org}/absences`);
  await page.waitForURL(`**${org}/members/playwright-member/absences`);
  await expect(page.getByTestId("member-absences-title")).toHaveText(
    "My absences",
  );

  // A colleague's page is read-only and has no calendar link.
  await page.goto(`${org}/members/cover-member`);
  await expect(page.getByTestId("page-title")).toHaveText("Cover Colleague");
  const details = page.getByTestId("member-details");
  await expect(details.getByTestId("member-details-name-input")).toBeDisabled();
  await expect(details.getByTestId("member-details-save")).toHaveCount(0);
  await expect(page.getByTestId("calendar-link-url")).toHaveCount(0);
  await expect(page.getByTestId("member-role")).toHaveCount(0);

  // Unknown members get a friendly message instead of an empty page.
  await page.goto(`${org}/members/nobody-here`);
  await expect(page.getByTestId("member-not-found")).toContainText(
    "isn’t on the roster",
  );
  await page.getByTestId("member-not-found-back").click();
  await expect(page.getByTestId("page-title")).toHaveText("Members");
});

test("an administrator adds a member and manages them on their page", {
  tag: "@admin",
}, async ({ page }) => {
  const name = `New Hire ${Date.now()}`;
  await signIn(page, "admin");
  await navigate(page, "members", "Members");
  await page.getByTestId("member-new-name").fill(name);
  await page
    .getByTestId("member-new-email")
    .fill(`hire-${Date.now()}@example.com`);
  await page.getByTestId("member-add").click();
  await expect(page.getByTestId("toast")).toHaveText(
    `${name} added to the team with a Mon–Fri schedule.`,
  );

  // Adding opens the new member's page.
  await expect(page.getByTestId("page-title")).toHaveText(name);
  await page.waitForURL(`**${org}/members/*`);
  const memberId = new URL(page.url()).pathname.split("/").at(-1);
  await expect(page.getByTestId("breadcrumbs")).toContainText(`Members${name}`);
  await expect(page.getByTestId("schedule-rule")).toHaveText("Mon–Fri");
  await expect(page.getByTestId("member-account-status")).toHaveText(
    "Not signed in yet",
  );

  const details = page.getByTestId("member-details");
  await details.getByTestId("member-details-weekly-hours-input").fill("32");
  await details.getByTestId("member-details-vacation-days-input").fill("20");
  await details.getByTestId("member-details-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Team member updated.");
  await expect(page.getByTestId("holiday-used-of")).toHaveText(
    "of 20 days used",
  );
  await expect(page.getByTestId("holiday-left")).toHaveText("20 days left");

  // The role can be changed here; it is a separate request.
  page.once("dialog", (confirm) => void confirm.accept());
  await page.getByTestId("member-role").selectOption("admin");
  await expect(page.getByTestId("toast")).toHaveText(
    `${name} is now an administrator.`,
  );
  page.once("dialog", (confirm) => void confirm.accept());
  await page.getByTestId("member-role").selectOption("member");
  await expect(page.getByTestId("toast")).toHaveText(
    `${name} is now a team member.`,
  );

  // The absences tab records time off that is approved right away.
  await page.getByTestId("member-tab-absences").click();
  await expect(page.getByTestId("member-absences-title")).toHaveText(
    `Absences of ${name}`,
  );
  await expect(page.getByTestId("absences-empty")).toHaveText(
    `${name} has no recorded absences.`,
  );

  // Deactivating hides them behind the "Show inactive" filter on the list.
  await page.getByTestId("member-tab-profile").click();
  await details.getByTestId("member-details-active").uncheck();
  await details.getByTestId("member-details-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Team member updated.");
  await expect(page.getByTestId("member-inactive")).toHaveText("Inactive");

  await page.getByTestId("nav-members").click();
  const card = page.getByTestId(`member-card-${memberId}`);
  await expect(card).toContainText("Inactive");
  await expect(card).toContainText("of 20 days");
  await page.getByTestId("members-show-inactive").uncheck();
  await expect(card).toHaveCount(0);
  await page.getByTestId("members-show-inactive").check();
  await expect(card).toBeVisible();
});

test("teams are created, linked to members, edited and deleted", {
  tag: "@admin",
}, async ({ page }) => {
  const name = `Night shift ${Date.now()}`;
  await signIn(page, "admin");
  await navigate(page, "teams", "Teams");
  await page.getByTestId("team-new").click();
  const dialog = page.getByTestId("team-dialog");
  await dialog.getByTestId("team-name-input").fill(name);
  await dialog.getByTestId("people-option-playwright-member").check();
  await dialog.getByTestId("people-option-cover-member").check();
  await dialog.getByTestId("team-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Team created.");

  const team = page.getByTestId(`team-card-${name}`);
  await expect(team).toContainText("Absences shared");
  await team.getByTestId("team-edit").click();
  await dialog.getByTestId("team-share-absences").uncheck();
  await dialog.getByTestId("team-save").click();
  await expect(team).toContainText("Absences private");

  // Member chips open the member's page, which lists the team.
  await team.getByTestId("team-member-cover-member").click();
  await expect(page.getByTestId("page-title")).toHaveText("Cover Colleague");
  await expect(page.getByTestId("member-teams")).toContainText(name);
  await page.getByTestId("member-teams-manage").click();

  page.once("dialog", (prompt) => void prompt.accept());
  await team.getByTestId("team-delete").click();
  await expect(page.getByTestId("toast")).toHaveText("Team deleted.");
  await expect(team).toHaveCount(0);
});

test("groups and tasks are created and removed on the tasks page", {
  tag: "@admin",
}, async ({ page }) => {
  const stamp = Date.now();
  const group = `Weekly rounds ${stamp}`;
  const task = `Check the boiler ${stamp}`;
  await signIn(page, "admin");
  await navigate(page, "tasks", "Tasks & groups");

  await page.getByTestId("group-new").click();
  const groupDialog = page.getByTestId("group-dialog");
  await groupDialog.getByTestId("group-name-input").fill(group);
  await groupDialog.getByTestId("policy-mode").selectOption("fixed");
  await groupDialog
    .getByTestId("policy-primary-owner")
    .selectOption("cover-member");
  await groupDialog.getByTestId("group-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Group created.");
  const panel = page.getByTestId(`group-card-${group}`);
  await expect(panel).toContainText("Fixed owner");
  await expect(panel).toContainText("Fixed: Cover Colleague");
  await expect(panel).toContainText("No tasks in this group yet.");

  await page.getByTestId("task-new").click();
  const taskDialog = page.getByTestId("task-editor");
  await taskDialog.getByTestId("task-editor-name-input").fill(task);
  await taskDialog
    .getByTestId("task-editor-group-input")
    .selectOption({ label: group });
  // Weekday chips are checkboxes hidden behind their labels.
  for (const day of ["tue", "wed", "thu", "fri"])
    await taskDialog.getByTestId(`task-editor-day-${day}`).click();
  await taskDialog.getByTestId("task-editor-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Task created.");
  const card = panel.getByTestId(`task-card-${task}`);
  await expect(card).toContainText("Every week · Mon");

  // Removing the group keeps its task as a standalone one with the same rule.
  page.on("dialog", (prompt) => void prompt.accept());
  await panel.getByTestId("group-delete").click();
  await expect(panel).toHaveCount(0);
  const standalone = page
    .getByTestId("standalone-tasks")
    .getByTestId(`task-card-${task}`);
  await expect(standalone).toContainText("Fixed: Cover Colleague");
  await standalone.getByTestId("task-delete").click();
  await expect(page.getByTestId("toast")).toHaveText("Task deleted.");
  await expect(standalone).toHaveCount(0);
});

test("absence requests filter by status, person and date", {
  tag: "@admin",
}, async ({ page }) => {
  await signIn(page, "admin");
  const today = new Date().toISOString().slice(0, 10);
  const year = Number(today.slice(0, 4));
  const past = `${year - 1}-03-02`;
  const future = `${year + 1}-03-02`;
  const add = (id: string, memberId: string, date: string) =>
    page.evaluate(
      async ({ id, memberId, date }) =>
        (
          await fetch("/api/orgs/playwright-org/absences", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id,
              memberId,
              type: "training",
              startDate: date,
              endDate: date,
              startTime: null,
              endTime: null,
              note: "",
            }),
          })
        ).status,
      { id, memberId, date },
    );
  const stamp = Date.now();
  const ids = [`filter-past-${stamp}`, `filter-future-${stamp}`] as const;
  expect(await add(ids[0], "cover-member", past)).toBe(200);
  expect(await add(ids[1], "cover-member", future)).toBe(200);
  await page.reload();

  await navigate(page, "absences", "Absence requests");
  const tab = (status: string) => page.getByTestId(`absence-status-${status}`);
  const name = (date: string) => {
    const format = (options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat("en-US", options).format(
        new Date(`${date}T12:00:00`),
      );
    return `Cover Colleague · Training · ${format({ month: "short", day: "numeric" })} – ${format({ month: "short", day: "numeric", year: "numeric" })}`;
  };
  // Cards are keyed by the absence ID; their label names person, type and dates.
  const pastCard = page.getByTestId(`absence-card-${ids[0]}`);
  const futureCard = page.getByTestId(`absence-card-${ids[1]}`);

  // An administrator's own records are approved, so not in the pending list.
  await expect(tab("pending")).toHaveAttribute("aria-selected", "true");
  await expect(futureCard).toHaveCount(0);
  await tab("approved").click();
  await expect(futureCard).toBeVisible();
  await expect(futureCard).toHaveAttribute("aria-label", name(future));
  await expect(pastCard).toHaveCount(0);
  await page.getByTestId("absences-include-past").check();
  await expect(pastCard).toBeVisible();
  await expect(pastCard).toHaveAttribute("aria-label", name(past));
  // Filters live in the URL, so a reload or a shared link keeps them.
  await expect(page).toHaveURL(/[?&]status=approved\b/);
  await expect(page).toHaveURL(/[?&]past=true\b/);
  await page.reload();
  await expect(tab("approved")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("absences-include-past")).toBeChecked();
  await expect(pastCard).toBeVisible();
  await expect(
    page.getByTestId("absences-past").getByTestId(`absence-card-${ids[0]}`),
  ).toBeVisible();

  await page.getByTestId("absences-person").selectOption("playwright-member");
  await expect(futureCard).toHaveCount(0);
  await page.getByTestId("absences-person").selectOption("all");
  await tab("all").click();
  await expect(futureCard).toBeVisible();

  // The member name links to that member's absences.
  await futureCard.getByTestId("absence-member").click();
  await page.waitForURL(`**${org}/members/cover-member/absences`);
  await expect(page.getByTestId("member-tab-absences")).toHaveAttribute(
    "aria-current",
    "page",
  );
  for (const id of ids)
    await page.evaluate(
      (id) =>
        fetch(`/api/orgs/playwright-org/absences/${id}`, { method: "DELETE" }),
      id,
    );
});

test("the plan keeps the chosen week and person in the URL", {
  tag: "@admin",
}, async ({ page }) => {
  await signIn(page, "admin");
  await page.getByTestId("period-next").click();
  await expect(page).toHaveURL(/[?&]week=\d{4}-\d{2}-\d{2}/);
  const week = new URL(page.url()).searchParams.get("week");
  await page.getByTestId("plan-member").selectOption("all");
  await expect(page).toHaveURL(/[?&]member=all\b/);

  await page.reload();
  await expect(page.getByTestId("plan-week")).toHaveValue(week ?? "");
  await expect(page.getByTestId("plan-member")).toHaveValue("all");

  // "Today" returns to this week and drops the week from the URL.
  await page.getByTestId("plan-today").click();
  await expect(page).not.toHaveURL(/[?&]week=/);
  await expect(page.getByTestId("plan-today")).toBeDisabled();
});

test("the layout works on a phone", { tag: "@member" }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "member");
  for (const path of [
    "",
    "/tasks",
    "/members",
    "/members/playwright-member",
    "/members/playwright-member/absences",
    "/teams",
    "/time",
    "/projects",
    "/expenses",
  ]) {
    await page.goto(`${org}${path}`);
    await expect(page.getByTestId("page-title")).toBeVisible();
    // Nothing makes the page scroll sideways.
    const overflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
      widest: [...document.querySelectorAll("body *")]
        .filter(
          (element) =>
            element.getBoundingClientRect().right > window.innerWidth + 1,
        )
        .slice(-3)
        .map((element) =>
          `${element.tagName}.${element.className}`.slice(0, 120),
        ),
    }));
    expect(
      overflow.page,
      `${path}: ${overflow.widest.join(" | ")}`,
    ).toBeLessThanOrEqual(overflow.viewport);
  }
});
