import { expect, type Page, test } from "@playwright/test";
import { accounts, signIn } from "./auth";

const org = "/o/playwright-org";

/** Clicks a sidebar entry and checks the page it opens. */
async function navigate(page: Page, link: string, heading = link) {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: link })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: heading }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: link }),
  ).toHaveAttribute("aria-current", "page");
}

for (const role of ["owner", "admin"] as const)
  test(`the ${role} reaches every page from the sidebar`, {
    tag: `@${role}`,
  }, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await signIn(page, role);
    for (const [link, heading] of [
      ["Tasks & groups"],
      ["Members"],
      ["Teams"],
      ["Absence requests"],
      ["Time tracking"],
      ["Expenses"],
      ["Audit log"],
      ["Organization"],
      ["Plan ahead", "Maintenance plan"],
    ] as const)
      await navigate(page, link, heading);

    // "My profile" opens the viewer's own member page on its first tab.
    await page.getByRole("link", { name: /My profile/ }).click();
    await page.waitForURL(`**${org}/members/${accounts[role].memberId}`);
    await expect(
      page.getByRole("heading", { level: 1, name: accounts[role].name }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Profile & settings" }),
    ).toHaveAttribute("aria-current", "page");
    // The calendar subscription is only offered on your own page.
    await expect(
      page.getByRole("textbox", { name: "Calendar subscription URL" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

test("team members don't see or reach administration pages", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "Audit log" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Organization" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Absence requests" })).toHaveCount(
    0,
  );

  for (const path of ["audit", "settings"]) {
    await page.goto(`${org}/${path}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Maintenance plan" }),
    ).toBeVisible();
  }
  // The absences page sends team members to their own absences.
  await page.goto(`${org}/absences`);
  await page.waitForURL(`**${org}/members/playwright-member/absences`);
  await expect(
    page.getByRole("heading", { name: "My absences" }),
  ).toBeVisible();

  // A colleague's page is read-only and has no calendar link.
  await page.goto(`${org}/members/cover-member`);
  const details = page.getByRole("form", {
    name: "Details for Cover Colleague",
  });
  await expect(details.getByLabel("Name")).toBeDisabled();
  await expect(
    details.getByRole("button", { name: "Save details" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Calendar subscription URL" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Cover Colleague role" }),
  ).toHaveCount(0);

  // Unknown members get a friendly message instead of an empty page.
  await page.goto(`${org}/members/nobody-here`);
  await expect(page.getByText(/isn’t on the roster/)).toBeVisible();
  await page.getByRole("link", { name: "Back to members" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Members" }),
  ).toBeVisible();
});

test("an administrator adds a member and manages them on their page", {
  tag: "@admin",
}, async ({ page }) => {
  const name = `New Hire ${Date.now()}`;
  await signIn(page, "admin");
  await navigate(page, "Members");
  await page.getByLabel("New member name").fill(name);
  await page
    .getByLabel("New member email")
    .fill(`hire-${Date.now()}@example.com`);
  await page.getByRole("button", { name: "Add member" }).click();
  await expect(page.getByRole("status")).toHaveText(
    `${name} added to the team with a Mon–Fri schedule.`,
  );

  // Adding opens the new member's page.
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Breadcrumb" }),
  ).toContainText(`Members${name}`);
  await expect(page.getByText("Mon–Fri", { exact: true })).toBeVisible();
  await expect(page.getByText("Not signed in yet")).toBeVisible();

  const details = page.getByRole("form", { name: `Details for ${name}` });
  await details.getByLabel("Contract hours per week").fill("32");
  await details.getByLabel("Holiday days per year").fill("20");
  await details.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("status")).toHaveText("Team member updated.");
  await expect(page.getByText("of 20 days used")).toBeVisible();
  await expect(page.getByText("20 days left")).toBeVisible();

  // The role can be changed here; it is a separate request.
  page.once("dialog", (confirm) => void confirm.accept());
  await page
    .getByRole("combobox", { name: `${name} role` })
    .selectOption("admin");
  await expect(page.getByRole("status")).toHaveText(
    `${name} is now an administrator.`,
  );
  page.once("dialog", (confirm) => void confirm.accept());
  await page
    .getByRole("combobox", { name: `${name} role` })
    .selectOption("member");
  await expect(page.getByRole("status")).toHaveText(
    `${name} is now a team member.`,
  );

  // The absences tab records time off that is approved right away.
  await page.getByRole("link", { name: "Absences", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: `Absences of ${name}` }),
  ).toBeVisible();
  await expect(
    page.getByText(`${name} has no recorded absences.`),
  ).toBeVisible();

  // Deactivating hides them behind the "Show inactive" filter on the list.
  await page.getByRole("link", { name: "Profile & settings" }).click();
  await details.getByLabel("Active").uncheck();
  await details.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("status")).toHaveText("Team member updated.");
  await expect(page.getByText("Inactive", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Members" }).first().click();
  const card = page.getByRole("link", { name: `Open ${name}` });
  await expect(card).toContainText("Inactive");
  await expect(card).toContainText("of 20 days");
  await page.getByLabel(/Show inactive/).uncheck();
  await expect(card).toHaveCount(0);
  await page.getByLabel(/Show inactive/).check();
  await expect(card).toBeVisible();
});

test("teams are created, linked to members, edited and deleted", {
  tag: "@admin",
}, async ({ page }) => {
  const name = `Night shift ${Date.now()}`;
  await signIn(page, "admin");
  await navigate(page, "Teams");
  await page.getByRole("button", { name: "New team" }).click();
  const dialog = page.getByRole("dialog", { name: "Create a team" });
  await dialog.getByLabel("Team name").fill(name);
  await dialog.getByRole("checkbox", { name: "Playwright Member" }).check();
  await dialog.getByRole("checkbox", { name: "Cover Colleague" }).check();
  await dialog.getByRole("button", { name: "Save team" }).click();
  await expect(page.getByRole("status")).toHaveText("Team created.");

  const team = page.getByRole("article", { name });
  await expect(team).toContainText("Absences shared");
  await team.getByRole("button", { name: `Edit ${name}` }).click();
  const edit = page.getByRole("dialog", { name: "Edit team" });
  await edit
    .getByRole("checkbox", { name: /see each other's absences/ })
    .uncheck();
  await edit.getByRole("button", { name: "Save team" }).click();
  await expect(team).toContainText("Absences private");

  // Member chips open the member's page, which lists the team.
  await team.getByRole("link", { name: "Cover Colleague" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Cover Colleague" }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Teams" })).toContainText(name);
  await page.getByRole("link", { name: "Manage teams →" }).click();

  page.once("dialog", (prompt) => void prompt.accept());
  await page
    .getByRole("article", { name })
    .getByRole("button", { name: `Delete ${name}` })
    .click();
  await expect(page.getByRole("status")).toHaveText("Team deleted.");
  await expect(page.getByRole("article", { name })).toHaveCount(0);
});

test("groups and tasks are created and removed on the tasks page", {
  tag: "@admin",
}, async ({ page }) => {
  const stamp = Date.now();
  const group = `Weekly rounds ${stamp}`;
  const task = `Check the boiler ${stamp}`;
  await signIn(page, "admin");
  await navigate(page, "Tasks & groups");

  await page.getByRole("button", { name: "New group" }).click();
  const groupDialog = page.getByRole("dialog", { name: "Create a task group" });
  await groupDialog.getByLabel("Group name").fill(group);
  const policy = groupDialog.getByRole("group", { name: "Assignment policy" });
  await policy.getByLabel("Assignment type").selectOption("fixed");
  await policy.getByLabel("Primary owner").selectOption("cover-member");
  await groupDialog.getByRole("button", { name: "Save group" }).click();
  await expect(page.getByRole("status")).toHaveText("Group created.");
  const panel = page.getByRole("region", { name: `Group ${group}` });
  await expect(panel).toContainText("Fixed owner");
  await expect(panel).toContainText("Fixed: Cover Colleague");
  await expect(panel).toContainText("No tasks in this group yet.");

  await page.getByRole("button", { name: "New task" }).click();
  const taskDialog = page.getByRole("dialog", { name: "Create a task" });
  await taskDialog.getByLabel("Task name").fill(task);
  await taskDialog
    .getByLabel("Assignment group")
    .selectOption({ label: group });
  // Weekday chips are checkboxes hidden behind their labels.
  for (const day of ["Tue", "Wed", "Thu", "Fri"])
    await taskDialog.getByText(day, { exact: true }).click();
  await taskDialog.getByRole("button", { name: "Save task" }).click();
  await expect(page.getByRole("status")).toHaveText("Task created.");
  const card = panel.getByRole("article", { name: task });
  await expect(card).toContainText("Every week · Mon");

  // Removing the group keeps its task as a standalone one with the same rule.
  page.on("dialog", (prompt) => void prompt.accept());
  await panel.getByRole("button", { name: "Delete group" }).click();
  await expect(panel).toHaveCount(0);
  const standalone = page
    .getByRole("region", { name: "Standalone tasks" })
    .getByRole("article", { name: task });
  await expect(standalone).toContainText("Fixed: Cover Colleague");
  await standalone.getByRole("button", { name: "Delete task" }).click();
  await expect(page.getByRole("status")).toHaveText("Task deleted.");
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
  const ids = [`filter-past-${stamp}`, `filter-future-${stamp}`];
  expect(await add(ids[0], "cover-member", past)).toBe(200);
  expect(await add(ids[1], "cover-member", future)).toBe(200);
  await page.reload();

  await navigate(page, "Absence requests");
  const tabs = page.getByRole("tablist", { name: "Filter by status" });
  const name = (date: string) => {
    const format = (options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat("en-US", options).format(
        new Date(`${date}T12:00:00`),
      );
    return `Cover Colleague · Training · ${format({ month: "short", day: "numeric" })} – ${format({ month: "short", day: "numeric", year: "numeric" })}`;
  };
  const pastCard = page.getByRole("article", { name: name(past) });
  const futureCard = page.getByRole("article", { name: name(future) });

  // An administrator's own records are approved, so not in the pending list.
  await expect(tabs.getByRole("tab", { name: /^Pending/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(futureCard).toHaveCount(0);
  await tabs.getByRole("tab", { name: /^Approved/ }).click();
  await expect(futureCard).toBeVisible();
  await expect(pastCard).toHaveCount(0);
  await page.getByLabel("Include past").check();
  await expect(pastCard).toBeVisible();
  // Filters live in the URL, so a reload or a shared link keeps them.
  await expect(page).toHaveURL(/[?&]status=approved\b/);
  await expect(page).toHaveURL(/[?&]past=true\b/);
  await page.reload();
  await expect(tabs.getByRole("tab", { name: /^Approved/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByLabel("Include past")).toBeChecked();
  await expect(pastCard).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Past" }).getByRole("article", {
      name: name(past),
    }),
  ).toBeVisible();

  await page.getByLabel("Filter by person").selectOption("playwright-member");
  await expect(futureCard).toHaveCount(0);
  await page.getByLabel("Filter by person").selectOption("all");
  await tabs.getByRole("tab", { name: "All" }).click();
  await expect(futureCard).toBeVisible();

  // The member name links to that member's absences.
  await futureCard.getByRole("link", { name: "Cover Colleague" }).click();
  await page.waitForURL(`**${org}/members/cover-member/absences`);
  await expect(page.getByRole("link", { name: /^Absences/ })).toHaveAttribute(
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
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page).toHaveURL(/[?&]week=\d{4}-\d{2}-\d{2}/);
  const week = new URL(page.url()).searchParams.get("week");
  await page.getByLabel("Show plan for").selectOption("all");
  await expect(page).toHaveURL(/[?&]member=all\b/);

  await page.reload();
  await expect(page.getByLabel("Choose a week")).toHaveValue(week ?? "");
  await expect(page.getByLabel("Show plan for")).toHaveValue("all");

  // "Today" returns to this week and drops the week from the URL.
  await page.getByRole("button", { name: "Today" }).click();
  await expect(page).not.toHaveURL(/[?&]week=/);
  await expect(page.getByRole("button", { name: "Today" })).toBeDisabled();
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
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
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
