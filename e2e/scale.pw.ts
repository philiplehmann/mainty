import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth";

/**
 * An organization with 50 members, 25 tasks in 5 groups and 3 teams stays
 * practical: pages load quickly, long lists can be searched, and people can
 * be picked and ordered without scrolling through everyone.
 */

const MEMBERS = 50;
const name = (index: number) =>
  `Scale Person ${String(index).padStart(2, "0")}`;

/** Creates the organization through the API as the signed-in owner. */
async function createLargeOrganization(page: Page): Promise<string> {
  return page.evaluate(
    async ({ count }) => {
      const json = async (path: string, method = "GET", body?: unknown) => {
        const response = await fetch(path, {
          method,
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (!response.ok)
          throw new Error(`${method} ${path}: ${response.status}`);
        return response.json();
      };
      const { organization } = await json("/api/orgs", "POST", {
        name: `Scale ${Date.now()}`,
      });
      const slug: string = organization.slug;
      const { state } = await json(`/api/orgs/${slug}/state`);
      const schedule = state.team[0].schedule;
      for (let index = 1; index <= count; index += 1)
        state.team.push({
          id: `scale-${index}`,
          name: `Scale Person ${String(index).padStart(2, "0")}`,
          email: null,
          accountLinked: false,
          role: "member",
          active: true,
          schedule: structuredClone(schedule),
          weeklyHours: 40,
          vacationDays: 25,
        });
      const ids: string[] = state.team.map(
        (person: { id: string }) => person.id,
      );
      state.groups = Array.from({ length: 5 }, (_, group) => ({
        id: `scale-group-${group}`,
        name: `Area ${group + 1}`,
        policy: {
          mode: "rotation",
          memberIds: ids.slice(group * 10, group * 10 + 10),
          rotationCycle: "week",
          anchorDate: "2026-01-05",
        },
      }));
      state.tasks = Array.from({ length: 25 }, (_, task) => ({
        id: `scale-task-${task}`,
        title: `Scale task ${task + 1}`,
        description: "",
        groupId: `scale-group-${task % 5}`,
        policy: null,
        weekdays: [task % 5],
        intervalWeeks: 1,
        startDate: "2026-01-05",
        time: null,
      }));
      state.teams = Array.from({ length: 3 }, (_, team) => ({
        id: `scale-team-${team}`,
        name: `Crew ${team + 1}`,
        shareAbsences: true,
        memberIds: ids.slice(team * 15, team * 15 + 20),
      }));
      await json(`/api/orgs/${slug}/state`, "PUT", state);
      return slug;
    },
    { count: MEMBERS },
  );
}

test("an organization with 50 members stays practical", {
  tag: "@owner",
}, async ({ page }) => {
  test.slow();
  page.on("dialog", (dialog) => void dialog.accept());
  await signIn(page, "owner");
  const slug = await createLargeOrganization(page);
  const org = `/o/${slug}`;

  try {
    // Every page renders the large plan quickly.
    for (const path of [
      "?member=all",
      "/tasks",
      "/members",
      "/teams",
      "/time",
    ]) {
      const started = Date.now();
      await page.goto(`${org}${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(Date.now() - started, `${path} load time`).toBeLessThan(5_000);
    }

    // The member list can be searched, and the search is kept in the URL.
    await page.goto(`${org}/members`);
    const members = page.getByRole("list", { name: "Members" });
    await expect(members.getByRole("listitem")).toHaveCount(MEMBERS + 1);
    await page.getByLabel("Find a member by name or email").fill("Person 4");
    await expect(members.getByRole("listitem")).toHaveCount(10);
    await expect(page).toHaveURL(/[?&]q=Person(\+|%20)4/);
    await page.reload();
    await expect(members.getByRole("listitem")).toHaveCount(10);

    // A group's rotation: find people, add them at once and move one to the
    // front without clicking through every position.
    await page.goto(`${org}/tasks`);
    await page
      .getByRole("region", { name: "Group Area 1" })
      .getByRole("button", { name: "Edit group" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Edit group" });
    await dialog.getByLabel("Find a person").fill("Person 4");
    await dialog.getByRole("button", { name: "Select shown" }).click();
    await dialog
      .getByRole("combobox", { name: `Position of ${name(45)}` })
      .selectOption("0");
    await expect(dialog.getByRole("listitem").first()).toContainText(name(45));
    // The save button stays in view however long the dialog is.
    await expect(
      dialog.getByRole("button", { name: "Save group" }),
    ).toBeInViewport();
    await dialog.getByRole("button", { name: "Save group" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("region", { name: "Group Area 1" }),
    ).toContainText(`20 people: ${name(45)}`);

    // A team keeps members that are filtered out of view when it is saved.
    await page.goto(`${org}/teams`);
    await page.getByRole("button", { name: "Edit Crew 1" }).click();
    const teamDialog = page.getByRole("dialog", { name: "Edit team" });
    await teamDialog.getByLabel("Find a person").fill(name(10));
    await teamDialog.getByLabel(name(10)).uncheck();
    await teamDialog.getByRole("button", { name: "Save team" }).click();
    await expect(teamDialog).toBeHidden();
    const crew = page.getByRole("article", { name: "Crew 1" });
    await expect(crew).not.toContainText(name(10));
    await expect(crew).toContainText(name(11));
    await expect(crew).toContainText(name(19));
  } finally {
    await page.evaluate(
      (slug) =>
        fetch(`/api/orgs/${slug}`, {
          method: "DELETE",
          credentials: "include",
        }),
      slug,
    );
  }
});
