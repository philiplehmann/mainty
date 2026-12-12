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
      await expect(page.getByTestId("page-title")).toBeVisible();
      expect(Date.now() - started, `${path} load time`).toBeLessThan(5_000);
    }

    // The member list can be searched, and the search is kept in the URL.
    await page.goto(`${org}/members`);
    // Each member's card is `member-card-<member id>`.
    const cards = page.getByTestId("member-list").getByTestId(/^member-card-/);
    await expect(cards).toHaveCount(MEMBERS + 1);
    await page.getByTestId("member-search").fill("Person 4");
    await expect(cards).toHaveCount(10);
    await expect(page).toHaveURL(/[?&]q=Person(\+|%20)4/);
    await page.reload();
    await expect(cards).toHaveCount(10);

    // A group's rotation: find people, add them at once and move one to the
    // front without clicking through every position.
    await page.goto(`${org}/tasks`);
    const group = page.getByTestId("group-card-Area 1");
    await group.getByTestId("group-edit").click();
    const dialog = page.getByTestId("group-dialog");
    await expect(dialog).toHaveAccessibleName("Edit group");
    await dialog.getByTestId("people-filter").fill("Person 4");
    await expect(dialog.getByTestId("people-select")).toHaveText(
      "Select shown",
    );
    await dialog.getByTestId("people-select").click();
    await dialog
      .getByTestId("roster-member-scale-45")
      .getByTestId("roster-position")
      .selectOption("0");
    // The rotation order is what's under test: rows are `roster-member-<member id>`.
    await expect(dialog.getByTestId(/^roster-member-/).first()).toContainText(
      name(45),
    );
    // The save button stays in view however long the dialog is.
    await expect(dialog.getByTestId("group-save")).toBeInViewport();
    await dialog.getByTestId("group-save").click();
    await expect(dialog).toBeHidden();
    await expect(group).toContainText(`20 people: ${name(45)}`);

    // A team keeps members that are filtered out of view when it is saved.
    await page.goto(`${org}/teams`);
    const crew = page.getByTestId("team-card-Crew 1");
    await crew.getByTestId("team-edit").click();
    const teamDialog = page.getByTestId("team-dialog");
    await expect(teamDialog).toHaveAccessibleName("Edit team");
    await teamDialog.getByTestId("people-filter").fill(name(10));
    await teamDialog.getByTestId("people-option-scale-10").uncheck();
    await teamDialog.getByTestId("team-save").click();
    await expect(teamDialog).toBeHidden();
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
