import {
  type Client,
  createOrg,
  expect,
  expectError,
  expectJson,
  type TestOrg,
  test,
  uid,
} from "./fixtures";

/** A finished entry as `POST /time` takes it. */
function newEntry(
  memberId: string,
  date: string,
  overrides: Partial<{
    id: string;
    startTime: string;
    endTime: string | null;
    comment: string;
    projectId: string | null;
    taskId: string | null;
  }> = {},
) {
  return {
    id: uid("time"),
    memberId,
    date,
    startTime: "09:00",
    endTime: "10:00",
    comment: "",
    ...overrides,
  };
}

let dayCounter = 0;
/**
 * A date of its own for each use, so entries of different tests never
 * overlap. Far in the future, away from the real "today".
 */
function freshDate() {
  const date = new Date(Date.UTC(2031, 0, 1 + dayCounter++));
  return date.toISOString().slice(0, 10);
}

function nextDay(date: string, days = 1) {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

/** The client's entries on one date (their own, or everyone's for admins). */
async function entriesOn(client: Client, org: TestOrg, date: string) {
  const { entries } = await expectJson(
    await client.get(org.path("/time"), { from: date, to: date }),
  );
  return entries as { id: string }[];
}

async function createProject(org: TestOrg, client: Client, archived = false) {
  const { project } = await expectJson(
    await client.post(org.path("/projects"), {
      id: uid("project"),
      name: uid("Project"),
      client: "",
      description: "",
      archived,
      issueSource: null,
    }),
  );
  return project as { id: string; name: string };
}

async function createTask(
  org: TestOrg,
  client: Client,
  projectId: string,
  done = false,
) {
  const { task } = await expectJson(
    await client.post(org.path(`/projects/${projectId}/tasks`), {
      id: uid("task"),
      name: uid("Task"),
      done,
      issue: "",
    }),
  );
  return task as { id: string };
}

/** Removes a running timer the client may have left, so timer tests start clean. */
async function clearTimer(client: Client, org: TestOrg) {
  const { running } = await expectJson(
    await client.get(org.path("/time"), {
      from: "2031-01-01",
      to: "2031-01-01",
    }),
  );
  if (running)
    await expectJson(await client.delete(org.path(`/time/${running.id}`)));
}

test.describe("time", { tag: "@api" }, () => {
  let org: TestOrg;
  let other: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Time Org");
    other = await createOrg(api, "Other Time Org");
  });

  test.describe("authentication", () => {
    test("every route needs a session", async ({ api }) => {
      const { anonymous } = api;
      const body = newEntry(org.ids.member, freshDate());
      for (const response of [
        await anonymous.get(org.path("/time"), {
          from: "2031-01-01",
          to: "2031-01-31",
        }),
        await anonymous.post(org.path("/time"), body),
        await anonymous.put(org.path(`/time/${body.id}`), body),
        await anonymous.delete(org.path(`/time/${body.id}`)),
        await anonymous.post(org.path("/time/start"), {
          date: "2031-01-01",
          time: "09:00",
        }),
        await anonymous.post(org.path("/time/stop"), {
          date: "2031-01-01",
          time: "10:00",
        }),
      ])
        await expectError(response, 401, "Sign in to use the planner.");
    });

    test("non-members get 404", async ({ api }) => {
      const { outsider } = api;
      const body = newEntry(org.ids.member, freshDate());
      for (const response of [
        await outsider.get(org.path("/time"), {
          from: "2031-01-01",
          to: "2031-01-31",
        }),
        await outsider.post(org.path("/time"), body),
        await outsider.put(org.path(`/time/${body.id}`), body),
        await outsider.delete(org.path(`/time/${body.id}`)),
        await outsider.post(org.path("/time/start"), {
          date: "2031-01-01",
          time: "09:00",
        }),
        await outsider.post(org.path("/time/stop"), {
          date: "2031-01-01",
          time: "10:00",
        }),
      ])
        await expectError(response, 404, "Organization not found.");
    });
  });

  test.describe("GET /time", () => {
    test("team members see only their own entries", async ({ api }) => {
      const date = freshDate();
      const own = newEntry(org.ids.member, date);
      const others = newEntry(org.ids.owner, date);
      await expectJson(await api.member.post(org.path("/time"), own));
      await expectJson(await api.admin.post(org.path("/time"), others));

      const report = await expectJson(
        await api.member.get(org.path("/time"), { from: date, to: date }),
      );
      expect(report).toEqual({
        entries: [
          {
            ...own,
            projectId: null,
            taskId: null,
            worklog: null,
          },
        ],
        running: null,
      });
      // Asking for their own ID explicitly is the same.
      const explicit = await expectJson(
        await api.member.get(org.path("/time"), {
          from: date,
          to: date,
          memberId: org.ids.member,
        }),
      );
      expect(explicit.entries.map(({ id }: { id: string }) => id)).toEqual([
        own.id,
      ]);
    });

    test("team members may not ask for someone else's time", async ({
      api,
    }) => {
      await expectError(
        await api.member.get(org.path("/time"), {
          from: "2031-01-01",
          to: "2031-01-31",
          memberId: org.ids.owner,
        }),
        403,
        "Team members may only see their own time.",
      );
    });

    test("administrators see everyone's entries, or one member's", async ({
      api,
    }) => {
      const date = freshDate();
      const first = newEntry(org.ids.member, date, {
        startTime: "13:00",
        endTime: "14:00",
      });
      const second = newEntry(org.ids.owner, date, {
        startTime: "08:00",
        endTime: "09:30",
      });
      await expectJson(await api.admin.post(org.path("/time"), first));
      await expectJson(await api.admin.post(org.path("/time"), second));

      const all = await expectJson(
        await api.admin.get(org.path("/time"), { from: date, to: date }),
      );
      // Sorted by date and start time.
      expect(all.entries.map(({ id }: { id: string }) => id)).toEqual([
        second.id,
        first.id,
      ]);
      expect(all.balances).toBeUndefined();
      const one = await expectJson(
        await api.owner.get(org.path("/time"), {
          from: date,
          to: date,
          memberId: org.ids.member,
        }),
      );
      expect(one.entries.map(({ id }: { id: string }) => id)).toEqual([
        first.id,
      ]);
    });

    test("only the date range is returned", async ({ api }) => {
      const before = freshDate();
      const inside = freshDate();
      const after = freshDate();
      for (const date of [before, inside, after])
        await expectJson(
          await api.member.post(
            org.path("/time"),
            newEntry(org.ids.member, date),
          ),
        );
      const { entries } = await expectJson(
        await api.member.get(org.path("/time"), { from: inside, to: inside }),
      );
      expect(entries.map(({ date }: { date: string }) => date)).toEqual([
        inside,
      ]);
    });

    test("a month report has balances, targets and today's time", async ({
      api,
    }) => {
      // A fresh organization, so no other entries count. 2030-03-04 is a Monday.
      const target = await createOrg(api, "Time Balance Org");
      const entries = [
        newEntry(target.ids.member, "2030-03-04", {
          startTime: "09:00",
          endTime: "17:00",
        }),
        newEntry(target.ids.member, "2030-03-05", {
          startTime: "09:00",
          endTime: "12:00",
        }),
        // Today: counts as worked this month, not towards the balance.
        newEntry(target.ids.member, "2030-03-06", {
          startTime: "08:00",
          endTime: "09:00",
        }),
        // Another month of the year is left out of the entries.
        newEntry(target.ids.member, "2030-04-01", {
          startTime: "08:00",
          endTime: "09:00",
        }),
      ];
      for (const entry of entries)
        await expectJson(await api.member.post(target.path("/time"), entry));

      const report = await expectJson(
        await api.member.get(target.path("/time"), {
          from: "2030-03-01",
          to: "2030-03-31",
          month: "2030-03",
          today: "2030-03-06",
        }),
      );
      expect(report.entries.map(({ id }: { id: string }) => id)).toEqual(
        entries.slice(0, 3).map(({ id }) => id),
      );
      expect(report.running).toBeNull();
      expect(report.todayWorked).toBe(60);
      // Only the member's own balance.
      expect(Object.keys(report.balances)).toEqual([target.ids.member]);
      // 40 hours over five weekdays: 480 minutes a day, and 4 and 5 March
      // (through yesterday) are due: 960 minutes, of which 660 were worked.
      expect(report.balances[target.ids.member]).toEqual({
        monthWorked: 720,
        monthTarget: 960,
        monthBalance: -300,
        yearBalance: -300,
        trackingSince: "2030-03-04",
      });
      const targets = report.targets[target.ids.member];
      expect(Object.keys(targets)).toHaveLength(31);
      expect(targets["2030-03-02"]).toBe(0); // Saturday
      expect(targets["2030-03-04"]).toBe(480);
      expect(targets["2030-03-06"]).toBe(480);

      // Administrators get everyone's balances, or one member's.
      const all = await expectJson(
        await api.admin.get(target.path("/time"), {
          from: "2030-03-01",
          to: "2030-03-31",
          month: "2030-03",
          today: "2030-03-06",
        }),
      );
      expect(Object.keys(all.balances).sort()).toEqual(
        Object.values(target.ids).sort(),
      );
      // Nobody tracked: no target or balance yet.
      expect(all.balances[target.ids.admin]).toEqual({
        monthWorked: 0,
        monthTarget: null,
        monthBalance: null,
        yearBalance: null,
        trackingSince: null,
      });
      // Today's time is always the viewer's own.
      expect(all.todayWorked).toBe(0);
      const one = await expectJson(
        await api.admin.get(target.path("/time"), {
          from: "2030-03-01",
          to: "2030-03-31",
          month: "2030-03",
          today: "2030-03-06",
          memberId: target.ids.member,
        }),
      );
      expect(Object.keys(one.balances)).toEqual([target.ids.member]);
      expect(Object.keys(one.targets)).toEqual([target.ids.member]);

      // A month without today filters the entries but has no balances.
      const plain = await expectJson(
        await api.member.get(target.path("/time"), {
          from: "2030-03-01",
          to: "2030-03-31",
          month: "2030-04",
        }),
      );
      expect(plain.entries.map(({ id }: { id: string }) => id)).toEqual([
        entries[3]?.id,
      ]);
      expect(plain.balances).toBeUndefined();
      expect(plain.todayWorked).toBeUndefined();
    });

    test("invalid calendar dates are refused", async ({ api }) => {
      for (const query of [
        { from: "2031-02-30", to: "2031-03-01" },
        { from: "2031-02-01", to: "2031-13-01" },
        {
          from: "2031-02-01",
          to: "2031-02-28",
          month: "2031-02",
          today: "2031-02-30",
        },
      ] as Record<string, string>[])
        await expectError(
          await api.member.get(org.path("/time"), query),
          400,
          "Choose valid dates.",
        );
    });

    test("rejects malformed queries", async ({ api }) => {
      for (const query of [
        {},
        { from: "2031-01-01" },
        { to: "2031-01-01" },
        { from: "2031-1-1", to: "2031-01-31" },
        { from: "2031-01-01", to: "tomorrow" },
        { from: "2031-01-01", to: "2031-01-31", month: "2031-13" },
        { from: "2031-01-01", to: "2031-01-31", month: "2031-1" },
        { from: "2031-01-01", to: "2031-01-31", today: "01.01.2031" },
        { from: "2031-01-01", to: "2031-01-31", memberId: "" },
        { from: "2031-01-01", to: "2031-01-31", memberId: "x".repeat(121) },
      ] as Record<string, string>[])
        await expectError(await api.admin.get(org.path("/time"), query), 422);
    });
  });

  test.describe("POST /time", () => {
    test("team members add their own time", async ({ api }) => {
      const date = freshDate();
      const body = newEntry(org.ids.member, date, {
        startTime: "08:15",
        endTime: "24:00",
        comment: "Late shift",
      });
      const { entry } = await expectJson(
        await api.member.post(org.path("/time"), body),
      );
      expect(entry).toEqual({ ...body, projectId: null, taskId: null });
      const { entries } = await expectJson(
        await api.member.get(org.path("/time"), { from: date, to: date }),
      );
      expect(entries).toEqual([
        { ...body, projectId: null, taskId: null, worklog: null },
      ]);
    });

    test("team members may not add time for others", async ({ api }) => {
      await expectError(
        await api.member.post(
          org.path("/time"),
          newEntry(org.ids.owner, freshDate()),
        ),
        403,
        "Team members may only track their own time.",
      );
    });

    test("checks access before the body, and the body before lookups", async ({
      api,
    }) => {
      // Naming someone else is refused even when the body is malformed.
      await expectError(
        await api.member.post(org.path("/time"), {
          ...newEntry(org.ids.owner, freshDate()),
          startTime: "not a time",
        }),
        403,
        "Team members may only track their own time.",
      );
      // An invalid entry is a 400 even when the entry doesn't exist.
      await expectError(
        await api.member.put(org.path(`/time/${uid("missing")}`), {
          ...newEntry(org.ids.member, freshDate()),
          date: "2031-02-30",
        }),
        400,
        "Choose a valid date.",
      );
    });

    test("administrators add time for others", async ({ api }) => {
      const date = freshDate();
      for (const [client, memberId] of [
        [api.admin, org.ids.member],
        [api.owner, org.ids.admin],
      ] as const) {
        const body = newEntry(memberId, date);
        await expectJson(await client.post(org.path("/time"), body));
        const { entries } = await expectJson(
          await api.owner.get(org.path("/time"), {
            from: date,
            to: date,
            memberId,
          }),
        );
        expect(entries.map(({ id }: { id: string }) => id)).toEqual([body.id]);
      }
    });

    test("the member must be on this organization's roster", async ({
      api,
    }) => {
      for (const memberId of ["nobody", other.ids.member])
        await expectError(
          await api.admin.post(
            org.path("/time"),
            newEntry(memberId, freshDate()),
          ),
          404,
          "Team member not found.",
        );
    });

    test("open-ended time needs the timer", async ({ api }) => {
      await expectError(
        await api.member.post(
          org.path("/time"),
          newEntry(org.ids.member, freshDate(), { endTime: null }),
        ),
        400,
        "Use the timer to track open-ended time.",
      );
    });

    test("the date must exist", async ({ api }) => {
      await expectError(
        await api.member.post(
          org.path("/time"),
          newEntry(org.ids.member, "2031-02-29"),
        ),
        400,
        "Choose a valid date.",
      );
    });

    test("the end must be after the start", async ({ api }) => {
      for (const endTime of ["09:00", "08:59"])
        await expectError(
          await api.member.post(
            org.path("/time"),
            newEntry(org.ids.member, freshDate(), { endTime }),
          ),
          400,
          "The end time must be after the start time.",
        );
    });

    test("comments are saved without surrounding spaces", async ({ api }) => {
      for (const comment of [" padded", "padded ", "  padded  "]) {
        const { entry } = await expectJson<{ entry: { comment: string } }>(
          await api.member.post(
            org.path("/time"),
            newEntry(org.ids.member, freshDate(), { comment }),
          ),
        );
        expect(entry.comment).toBe("padded");
      }
    });

    test("entries of one person may not overlap", async ({ api }) => {
      const date = freshDate();
      await expectJson(
        await api.member.post(
          org.path("/time"),
          newEntry(org.ids.member, date, {
            startTime: "10:00",
            endTime: "12:00",
          }),
        ),
      );
      for (const [startTime, endTime] of [
        ["09:00", "10:01"],
        ["11:59", "13:00"],
        ["10:30", "11:00"],
        ["09:00", "13:00"],
      ])
        await expectError(
          await api.member.post(
            org.path("/time"),
            newEntry(org.ids.member, date, { startTime, endTime }),
          ),
          409,
          "This overlaps the entry from 10:00 to 12:00.",
        );
      // Touching entries are fine, and so is someone else at the same time.
      await expectJson(
        await api.member.post(
          org.path("/time"),
          newEntry(org.ids.member, date, {
            startTime: "12:00",
            endTime: "13:00",
          }),
        ),
      );
      await expectJson(
        await api.admin.post(
          org.path("/time"),
          newEntry(org.ids.admin, date, {
            startTime: "10:00",
            endTime: "12:00",
          }),
        ),
      );
    });

    test("an entry ID that is already taken is refused", async ({ api }) => {
      const body = newEntry(org.ids.member, freshDate());
      await expectJson(await api.member.post(org.path("/time"), body));
      // Regression: the primary-key violation used to answer 500.
      await expectError(
        await api.member.post(org.path("/time"), {
          ...body,
          date: freshDate(),
        }),
        409,
      );
    });

    test("books time to a project and task", async ({ api }) => {
      const project = await createProject(org, api.admin);
      const task = await createTask(org, api.admin, project.id);
      const date = freshDate();
      const projectOnly = newEntry(org.ids.member, date, {
        startTime: "08:00",
        endTime: "09:00",
        projectId: project.id,
      });
      const withTask = newEntry(org.ids.member, date, {
        startTime: "09:00",
        endTime: "10:30",
        projectId: project.id,
        taskId: task.id,
      });
      for (const body of [projectOnly, withTask]) {
        const { entry } = await expectJson(
          await api.member.post(org.path("/time"), body),
        );
        expect(entry).toEqual({ taskId: null, ...body });
      }
      const { entries } = await expectJson(
        await api.member.get(org.path("/time"), { from: date, to: date }),
      );
      expect(entries).toEqual([
        expect.objectContaining({ projectId: project.id, taskId: null }),
        expect.objectContaining({ projectId: project.id, taskId: task.id }),
      ]);
      const { minutes } = await expectJson(
        await api.member.get(org.path("/projects")),
      );
      expect(minutes[project.id]).toBe(150);
      expect(minutes[task.id]).toBe(90);
    });

    test("a task needs its project", async ({ api }) => {
      const project = await createProject(org, api.admin);
      const task = await createTask(org, api.admin, project.id);
      await expectError(
        await api.member.post(
          org.path("/time"),
          newEntry(org.ids.member, freshDate(), { taskId: task.id }),
        ),
        400,
        "Choose the task's project.",
      );
    });

    test("the project must be this organization's", async ({ api }) => {
      const foreign = await createProject(other, api.owner);
      for (const projectId of ["no-such-project", foreign.id])
        await expectError(
          await api.member.post(
            org.path("/time"),
            newEntry(org.ids.member, freshDate(), { projectId }),
          ),
          404,
          "Project not found.",
        );
    });

    test("archived projects take no new time", async ({ api }) => {
      const project = await createProject(org, api.admin, true);
      await expectError(
        await api.member.post(
          org.path("/time"),
          newEntry(org.ids.member, freshDate(), { projectId: project.id }),
        ),
        400,
        "This project is archived and takes no new time.",
      );
    });

    test("the task must belong to the project", async ({ api }) => {
      const project = await createProject(org, api.admin);
      const second = await createProject(org, api.admin);
      const elsewhere = await createTask(org, api.admin, second.id);
      for (const taskId of ["no-such-task", elsewhere.id])
        await expectError(
          await api.member.post(
            org.path("/time"),
            newEntry(org.ids.member, freshDate(), {
              projectId: project.id,
              taskId,
            }),
          ),
          404,
          "Task not found in this project.",
        );
    });

    test("done tasks take no new time", async ({ api }) => {
      const project = await createProject(org, api.admin);
      const task = await createTask(org, api.admin, project.id, true);
      await expectError(
        await api.member.post(
          org.path("/time"),
          newEntry(org.ids.member, freshDate(), {
            projectId: project.id,
            taskId: task.id,
          }),
        ),
        400,
        "This task is done and takes no new time.",
      );
    });

    test("rejects malformed bodies", async ({ api }) => {
      const valid = newEntry(org.ids.member, freshDate());
      const { id: _id, ...withoutId } = valid;
      const { comment: _comment, ...withoutComment } = valid;
      const { endTime: _endTime, ...withoutEnd } = valid;
      for (const body of [
        {},
        withoutId,
        withoutComment,
        withoutEnd,
        { ...valid, id: "" },
        { ...valid, id: "x".repeat(121) },
        { ...valid, date: "2031-1-1" },
        { ...valid, date: 20310101 },
        { ...valid, startTime: "9:00" },
        { ...valid, startTime: "24:00" },
        { ...valid, endTime: "24:01" },
        { ...valid, endTime: "10:60" },
        { ...valid, comment: "x".repeat(501) },
        { ...valid, comment: null },
        { ...valid, projectId: "" },
        { ...valid, taskId: 7 },
      ])
        await expectError(await api.member.post(org.path("/time"), body), 422);
      // Naming anyone but themselves is an access failure, checked first.
      await expectError(
        await api.member.post(org.path("/time"), { ...valid, memberId: "" }),
        403,
      );
    });
  });

  test.describe("PUT /time/:entryId", () => {
    test("team members correct their own entries", async ({ api }) => {
      const date = freshDate();
      const body = newEntry(org.ids.member, date);
      await expectJson(await api.member.post(org.path("/time"), body));
      const later = freshDate();
      const change = {
        ...body,
        // The ID in the path wins.
        id: "ignored",
        date: later,
        startTime: "13:00",
        endTime: "15:30",
        comment: "Moved",
      };
      const { entry } = await expectJson(
        await api.member.put(org.path(`/time/${body.id}`), change),
      );
      expect(entry).toEqual({
        ...change,
        id: body.id,
        projectId: null,
        taskId: null,
      });
      expect(await entriesOn(api.member, org, date)).toEqual([]);
      const { entries } = await expectJson(
        await api.member.get(org.path("/time"), { from: later, to: later }),
      );
      expect(entries).toEqual([{ ...entry, worklog: null }]);
    });

    test("administrators correct anyone's entries", async ({ api }) => {
      const date = freshDate();
      const body = newEntry(org.ids.member, date);
      await expectJson(await api.member.post(org.path("/time"), body));
      // Moving it to another member, too.
      await expectJson(
        await api.admin.put(org.path(`/time/${body.id}`), {
          ...body,
          memberId: org.ids.owner,
          comment: "Was the owner's",
        }),
      );
      expect(await entriesOn(api.member, org, date)).toEqual([]);
      const { entries } = await expectJson(
        await api.owner.get(org.path("/time"), {
          from: date,
          to: date,
          memberId: org.ids.owner,
        }),
      );
      expect(entries).toEqual([
        expect.objectContaining({ id: body.id, comment: "Was the owner's" }),
      ]);
    });

    test("an unknown entry, or another organization's, is 404", async ({
      api,
    }) => {
      const foreign = newEntry(other.ids.member, freshDate());
      await expectJson(await api.member.post(other.path("/time"), foreign));
      for (const id of ["no-such-entry", foreign.id])
        await expectError(
          await api.admin.put(org.path(`/time/${id}`), {
            ...foreign,
            memberId: org.ids.member,
          }),
          404,
          "Time entry not found.",
        );
    });

    test("team members may not change others' entries", async ({ api }) => {
      const body = newEntry(org.ids.owner, freshDate());
      await expectJson(await api.owner.post(org.path("/time"), body));
      // Others' time is hidden from team members, so it looks missing.
      await expectError(
        await api.member.put(org.path(`/time/${body.id}`), {
          ...body,
          memberId: org.ids.member,
        }),
        404,
        "Time entry not found.",
      );
      // Nor give their own entry to someone else.
      const own = newEntry(org.ids.member, freshDate());
      await expectJson(await api.member.post(org.path("/time"), own));
      await expectError(
        await api.member.put(org.path(`/time/${own.id}`), {
          ...own,
          memberId: org.ids.owner,
        }),
        403,
        "Team members may only track their own time.",
      );
    });

    test("an administrator may not move an entry off the roster", async ({
      api,
    }) => {
      const body = newEntry(org.ids.member, freshDate());
      await expectJson(await api.member.post(org.path("/time"), body));
      await expectError(
        await api.admin.put(org.path(`/time/${body.id}`), {
          ...body,
          memberId: "nobody",
        }),
        404,
        "Team member not found.",
      );
    });

    test("finished entries need an end time", async ({ api }) => {
      const body = newEntry(org.ids.member, freshDate());
      await expectJson(await api.member.post(org.path("/time"), body));
      await expectError(
        await api.member.put(org.path(`/time/${body.id}`), {
          ...body,
          endTime: null,
        }),
        400,
        "Enter an end time.",
      );
    });

    test("validates the entry", async ({ api }) => {
      const body = newEntry(org.ids.member, freshDate());
      await expectJson(await api.member.post(org.path("/time"), body));
      const path = org.path(`/time/${body.id}`);
      await expectError(
        await api.member.put(path, { ...body, date: "2031-04-31" }),
        400,
        "Choose a valid date.",
      );
      await expectError(
        await api.member.put(path, { ...body, endTime: "08:00" }),
        400,
        "The end time must be after the start time.",
      );
      expect(
        (
          await expectJson<{ entry: { comment: string } }>(
            await api.member.put(path, { ...body, comment: "trailing " }),
          )
        ).entry.comment,
      ).toBe("trailing");
      await expectError(
        await api.member.put(path, { ...body, startTime: "7:00" }),
        422,
      );
      await expectError(
        await api.member.put(path, { ...body, comment: "x".repeat(501) }),
        422,
      );
      await expectError(
        await api.member.put(path, { ...body, memberId: undefined }),
        422,
      );
    });

    test("may not overlap another entry, but may keep its own time", async ({
      api,
    }) => {
      const date = freshDate();
      const first = newEntry(org.ids.member, date, {
        startTime: "09:00",
        endTime: "10:00",
      });
      const second = newEntry(org.ids.member, date, {
        startTime: "11:00",
        endTime: "12:00",
      });
      for (const body of [first, second])
        await expectJson(await api.member.post(org.path("/time"), body));
      await expectError(
        await api.member.put(org.path(`/time/${second.id}`), {
          ...second,
          startTime: "09:30",
        }),
        409,
        "This overlaps the entry from 09:00 to 10:00.",
      );
      // Overlapping its own old time is fine.
      const { entry } = await expectJson(
        await api.member.put(org.path(`/time/${second.id}`), {
          ...second,
          startTime: "10:00",
          endTime: "11:30",
        }),
      );
      expect(entry).toMatchObject({ startTime: "10:00", endTime: "11:30" });
    });

    test("keeps an archived project and done task it already had", async ({
      api,
    }) => {
      const project = await createProject(org, api.admin);
      const task = await createTask(org, api.admin, project.id);
      const body = newEntry(org.ids.member, freshDate(), {
        projectId: project.id,
        taskId: task.id,
      });
      await expectJson(await api.member.post(org.path("/time"), body));
      await expectJson(
        await api.admin.put(org.path(`/projects/${project.id}`), {
          id: project.id,
          name: project.name,
          client: "",
          description: "",
          archived: true,
          issueSource: null,
        }),
      );
      await expectJson(
        await api.admin.put(
          org.path(`/projects/${project.id}/tasks/${task.id}`),
          {
            id: task.id,
            name: "Finished",
            done: true,
            issue: "",
          },
        ),
      );
      const { entry } = await expectJson(
        await api.member.put(org.path(`/time/${body.id}`), {
          ...body,
          comment: "Still booked",
        }),
      );
      expect(entry).toMatchObject({
        projectId: project.id,
        taskId: task.id,
        comment: "Still booked",
      });

      // Other entries can't be moved onto them.
      const open = await createProject(org, api.admin);
      const plain = newEntry(org.ids.member, freshDate(), {
        projectId: open.id,
      });
      await expectJson(await api.member.post(org.path("/time"), plain));
      await expectError(
        await api.member.put(org.path(`/time/${plain.id}`), {
          ...plain,
          projectId: project.id,
        }),
        400,
        "This project is archived and takes no new time.",
      );

      // Nor a done task of an open project.
      const doneTask = await createTask(org, api.admin, open.id, true);
      await expectError(
        await api.member.put(org.path(`/time/${plain.id}`), {
          ...plain,
          taskId: doneTask.id,
        }),
        400,
        "This task is done and takes no new time.",
      );
      await expectError(
        await api.member.put(org.path(`/time/${plain.id}`), {
          ...plain,
          projectId: null,
          taskId: doneTask.id,
        }),
        400,
        "Choose the task's project.",
      );
      await expectError(
        await api.member.put(org.path(`/time/${plain.id}`), {
          ...plain,
          projectId: "no-such-project",
        }),
        404,
        "Project not found.",
      );
      await expectError(
        await api.member.put(org.path(`/time/${plain.id}`), {
          ...plain,
          taskId: task.id,
        }),
        404,
        "Task not found in this project.",
      );
    });
  });

  test.describe("DELETE /time/:entryId", () => {
    test("team members remove their own entries", async ({ api }) => {
      const date = freshDate();
      const body = newEntry(org.ids.member, date);
      await expectJson(await api.member.post(org.path("/time"), body));
      expect(
        await expectJson(await api.member.delete(org.path(`/time/${body.id}`))),
      ).toEqual({ deleted: true });
      expect(await entriesOn(api.member, org, date)).toEqual([]);
      await expectError(
        await api.member.delete(org.path(`/time/${body.id}`)),
        404,
        "Time entry not found.",
      );
    });

    test("administrators remove anyone's entries", async ({ api }) => {
      const date = freshDate();
      const body = newEntry(org.ids.member, date);
      await expectJson(await api.member.post(org.path("/time"), body));
      expect(
        await expectJson(await api.admin.delete(org.path(`/time/${body.id}`))),
      ).toEqual({ deleted: true });
      expect(await entriesOn(api.member, org, date)).toEqual([]);
    });

    test("team members may not remove others' entries", async ({ api }) => {
      const date = freshDate();
      const body = newEntry(org.ids.admin, date);
      await expectJson(await api.admin.post(org.path("/time"), body));
      await expectError(
        await api.member.delete(org.path(`/time/${body.id}`)),
        404,
        "Time entry not found.",
      );
      expect(
        (await entriesOn(api.admin, org, date)).map(({ id }) => id),
      ).toEqual([body.id]);
    });

    test("an unknown entry, or another organization's, is 404", async ({
      api,
    }) => {
      const foreign = newEntry(other.ids.member, freshDate());
      await expectJson(await api.member.post(other.path("/time"), foreign));
      for (const id of ["no-such-entry", foreign.id])
        await expectError(
          await api.owner.delete(org.path(`/time/${id}`)),
          404,
          "Time entry not found.",
        );
    });
  });

  test.describe("timer", () => {
    test.beforeEach(async ({ api }) => {
      await clearTimer(api.member, org);
      await clearTimer(api.admin, org);
    });

    test("POST /time/start starts the viewer's timer", async ({ api }) => {
      const date = freshDate();
      const { entry } = await expectJson(
        await api.member.post(org.path("/time/start"), {
          date,
          time: "09:15",
          comment: "  Writing tests  ",
        }),
      );
      expect(entry).toEqual({
        id: expect.stringMatching(/^time-/),
        memberId: org.ids.member,
        date,
        startTime: "09:15",
        endTime: null,
        comment: "Writing tests",
        projectId: null,
        taskId: null,
      });
      const report = await expectJson(
        await api.member.get(org.path("/time"), { from: date, to: date }),
      );
      expect(report.running).toEqual({ ...entry, worklog: null });
      expect(report.entries).toEqual([{ ...entry, worklog: null }]);
      // Only the viewer's own timer is reported as running.
      const admins = await expectJson(
        await api.admin.get(org.path("/time"), { from: date, to: date }),
      );
      expect(admins.running).toBeNull();
      expect(admins.entries.map(({ id }: { id: string }) => id)).toEqual([
        entry.id,
      ]);
    });

    test("a running entry can be edited and stays open", async ({ api }) => {
      const date = freshDate();
      const { entry } = await expectJson(
        await api.member.post(org.path("/time/start"), { date, time: "09:00" }),
      );
      const { entry: changed } = await expectJson(
        await api.member.put(org.path(`/time/${entry.id}`), {
          ...entry,
          startTime: "08:30",
          comment: "Earlier",
        }),
      );
      expect(changed).toMatchObject({ startTime: "08:30", endTime: null });
      const { running } = await expectJson(
        await api.member.get(org.path("/time"), { from: date, to: date }),
      );
      expect(running).toMatchObject({ id: entry.id, comment: "Earlier" });
    });

    test("only one timer runs at a time", async ({ api }) => {
      const date = freshDate();
      await expectJson(
        await api.member.post(org.path("/time/start"), { date, time: "09:00" }),
      );
      await expectError(
        await api.member.post(org.path("/time/start"), {
          date: freshDate(),
          time: "09:00",
        }),
        409,
        "Your timer is already running.",
      );
      // Someone else's timer is independent.
      await expectJson(
        await api.admin.post(org.path("/time/start"), { date, time: "09:00" }),
      );
    });

    test("a timer may not start inside another entry", async ({ api }) => {
      const date = freshDate();
      await expectJson(
        await api.member.post(
          org.path("/time"),
          newEntry(org.ids.member, date, {
            startTime: "14:00",
            endTime: "15:00",
          }),
        ),
      );
      // A running timer counts up to midnight.
      for (const time of ["14:30", "10:00"])
        await expectError(
          await api.member.post(org.path("/time/start"), { date, time }),
          409,
          "This overlaps the entry from 14:00 to 15:00.",
        );
      await expectJson(
        await api.member.post(org.path("/time/start"), { date, time: "15:00" }),
      );
      // Nor may an entry be added after a running timer that day.
      await expectError(
        await api.member.post(
          org.path("/time"),
          newEntry(org.ids.member, date, {
            startTime: "20:00",
            endTime: "21:00",
          }),
        ),
        409,
        "This overlaps the entry from 15:00 to now (running).",
      );
    });

    test("books the timer to a project and task", async ({ api }) => {
      const project = await createProject(org, api.admin);
      const task = await createTask(org, api.admin, project.id);
      const { entry } = await expectJson(
        await api.member.post(org.path("/time/start"), {
          date: freshDate(),
          time: "09:00",
          projectId: project.id,
          taskId: task.id,
        }),
      );
      expect(entry).toMatchObject({ projectId: project.id, taskId: task.id });
    });

    test("the timer's booking is checked", async ({ api }) => {
      const archived = await createProject(org, api.admin, true);
      const project = await createProject(org, api.admin);
      const done = await createTask(org, api.admin, project.id, true);
      const start = (booking: Record<string, string | null>) =>
        api.member.post(org.path("/time/start"), {
          date: freshDate(),
          time: "09:00",
          ...booking,
        });
      await expectError(
        await start({ taskId: done.id }),
        400,
        "Choose the task's project.",
      );
      await expectError(
        await start({ projectId: "no-such-project" }),
        404,
        "Project not found.",
      );
      await expectError(
        await start({ projectId: archived.id }),
        400,
        "This project is archived and takes no new time.",
      );
      await expectError(
        await start({ projectId: project.id, taskId: "no-such-task" }),
        404,
        "Task not found in this project.",
      );
      await expectError(
        await start({ projectId: project.id, taskId: done.id }),
        400,
        "This task is done and takes no new time.",
      );
      // Nothing was started.
      const { running } = await expectJson(
        await api.member.get(org.path("/time"), {
          from: "2031-01-01",
          to: "2031-01-01",
        }),
      );
      expect(running).toBeNull();
    });

    test("POST /time/start validates its input", async ({ api }) => {
      await expectError(
        await api.member.post(org.path("/time/start"), {
          date: "2031-02-31",
          time: "09:00",
        }),
        400,
        "Choose a valid date.",
      );
      for (const body of [
        {},
        { date: "2031-01-01" },
        { time: "09:00" },
        { date: "2031-1-1", time: "09:00" },
        { date: "2031-01-01", time: "24:00" },
        { date: "2031-01-01", time: "9:00" },
        { date: "2031-01-01", time: "09:00", comment: "x".repeat(501) },
        { date: "2031-01-01", time: "09:00", projectId: "" },
        { date: "2031-01-01", time: "09:00", taskId: 3 },
      ])
        await expectError(
          await api.member.post(org.path("/time/start"), body),
          422,
        );
    });

    test("POST /time/stop ends the timer on the same day", async ({ api }) => {
      const date = freshDate();
      const { entry } = await expectJson(
        await api.member.post(org.path("/time/start"), { date, time: "09:00" }),
      );
      const result = await expectJson(
        await api.member.post(org.path("/time/stop"), {
          date,
          time: "11:45",
        }),
      );
      expect(result).toEqual({
        entries: [{ ...entry, endTime: "11:45", worklog: null }],
        notice: null,
      });
      const report = await expectJson(
        await api.member.get(org.path("/time"), { from: date, to: date }),
      );
      expect(report.running).toBeNull();
      expect(report.entries).toEqual([
        { ...entry, endTime: "11:45", worklog: null },
      ]);
    });

    test("stopping without a running timer is refused", async ({ api }) => {
      await expectError(
        await api.member.post(org.path("/time/stop"), {
          date: "2031-01-01",
          time: "10:00",
        }),
        409,
        "Your timer is not running.",
      );
    });

    test("the timer cannot stop before it started", async ({ api }) => {
      const date = freshDate();
      await expectJson(
        await api.member.post(org.path("/time/start"), { date, time: "09:00" }),
      );
      for (const stop of [
        { date, time: "08:59" },
        { date: nextDay(date, -1), time: "23:00" },
      ])
        await expectError(
          await api.member.post(org.path("/time/stop"), stop),
          400,
          "The timer cannot stop before it started.",
        );
    });

    test("stopping within the starting minute discards the entry", async ({
      api,
    }) => {
      const date = freshDate();
      await expectJson(
        await api.member.post(org.path("/time/start"), { date, time: "09:00" }),
      );
      expect(
        await expectJson(
          await api.member.post(org.path("/time/stop"), {
            date,
            time: "09:00",
          }),
        ),
      ).toEqual({
        entries: [],
        notice: "Less than a minute was tracked, so nothing was saved.",
      });
      const report = await expectJson(
        await api.member.get(org.path("/time"), { from: date, to: date }),
      );
      expect(report).toEqual({ entries: [], running: null });
    });

    test("a timer stopped the next day is split at midnight", async ({
      api,
    }) => {
      const project = await createProject(org, api.admin);
      const date = freshDate();
      const next = freshDate();
      expect(next).toBe(nextDay(date));
      const { entry } = await expectJson(
        await api.member.post(org.path("/time/start"), {
          date,
          time: "22:00",
          comment: "Night shift",
          projectId: project.id,
        }),
      );
      const result = await expectJson(
        await api.member.post(org.path("/time/stop"), {
          date: next,
          time: "01:30",
        }),
      );
      expect(result).toEqual({
        entries: [
          { ...entry, endTime: "24:00", worklog: null },
          {
            id: expect.stringMatching(/^time-/),
            memberId: org.ids.member,
            date: next,
            startTime: "00:00",
            endTime: "01:30",
            comment: "Night shift",
            projectId: project.id,
            taskId: null,
          },
        ],
        notice: null,
      });
      const { entries } = await expectJson(
        await api.member.get(org.path("/time"), { from: date, to: next }),
      );
      expect(
        entries.map(({ date, startTime, endTime }: Record<string, string>) => [
          date,
          startTime,
          endTime,
        ]),
      ).toEqual([
        [date, "22:00", "24:00"],
        [next, "00:00", "01:30"],
      ]);
    });

    test("a timer stopped exactly at midnight ends at 24:00", async ({
      api,
    }) => {
      const date = freshDate();
      const next = freshDate();
      const { entry } = await expectJson(
        await api.member.post(org.path("/time/start"), { date, time: "23:00" }),
      );
      const result = await expectJson(
        await api.member.post(org.path("/time/stop"), {
          date: next,
          time: "00:00",
        }),
      );
      expect(result.entries).toEqual([
        { ...entry, endTime: "24:00", worklog: null },
      ]);
      expect(result.notice).toBe(
        `The timer ran since ${date}; it was stopped at midnight that day. Please check the entry.`,
      );
    });

    test("a timer that ran for days stops at the first midnight", async ({
      api,
    }) => {
      const date = freshDate();
      freshDate();
      const later = freshDate();
      const { entry } = await expectJson(
        await api.member.post(org.path("/time/start"), { date, time: "17:00" }),
      );
      const result = await expectJson(
        await api.member.post(org.path("/time/stop"), {
          date: later,
          time: "09:00",
        }),
      );
      expect(result).toEqual({
        entries: [{ ...entry, endTime: "24:00", worklog: null }],
        notice: `The timer ran since ${date}; it was stopped at midnight that day. Please check the entry.`,
      });
      expect(await entriesOn(api.member, org, later)).toEqual([]);
    });

    test("the continued entry may not overlap the next day's time", async ({
      api,
    }) => {
      const date = freshDate();
      const next = freshDate();
      await expectJson(
        await api.member.post(
          org.path("/time"),
          newEntry(org.ids.member, next, {
            startTime: "00:30",
            endTime: "01:00",
          }),
        ),
      );
      const { entry } = await expectJson(
        await api.member.post(org.path("/time/start"), { date, time: "23:00" }),
      );
      await expectError(
        await api.member.post(org.path("/time/stop"), {
          date: next,
          time: "02:00",
        }),
        409,
        "This overlaps the entry from 00:30 to 01:00.",
      );
      // Nothing changed: the timer still runs.
      const { running } = await expectJson(
        await api.member.get(org.path("/time"), { from: date, to: date }),
      );
      expect(running).toEqual({ ...entry, worklog: null });
    });

    test("POST /time/stop validates its input", async ({ api }) => {
      await expectError(
        await api.member.post(org.path("/time/stop"), {
          date: "2031-02-30",
          time: "10:00",
        }),
        400,
        "Invalid stop time.",
      );
      for (const body of [
        {},
        { date: "2031-01-01" },
        { time: "10:00" },
        { date: "2031-01-01", time: "24:00" },
        { date: "2031-01-01", time: "10:5" },
        { date: "01/01/2031", time: "10:00" },
      ])
        await expectError(
          await api.member.post(org.path("/time/stop"), body),
          422,
        );
    });
  });
});

test.describe("GET /time/report", { tag: "@api" }, () => {
  let org: TestOrg;
  // Monday 7 to Sunday 13 March 2033.
  const period = { from: "2033-03-07", to: "2033-03-13" };
  const report = (
    client: Client,
    params: Record<string, string> & { format: string },
  ) => client.get(org.path("/time/report"), { ...period, ...params });

  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Work Hours Org");
    const add = (
      memberId: string,
      date: string,
      startTime: string,
      endTime: string,
    ) =>
      api.admin.post(
        org.path("/time"),
        newEntry(memberId, date, { startTime, endTime, comment: "Pumps" }),
      );
    // Monday: 8:30 h with a 45-minute break.
    await expectJson(await add(org.ids.member, "2033-03-07", "08:00", "12:00"));
    await expectJson(await add(org.ids.member, "2033-03-07", "12:45", "17:15"));
    // Tuesday: 8 h without a break, against Art. 15 ArG.
    await expectJson(await add(org.ids.member, "2033-03-08", "08:00", "16:00"));
    await expectJson(await add(org.ids.admin, "2033-03-07", "09:00", "11:00"));
  });

  test("answers the report as JSON with days, weeks and rule checks", async ({
    api,
  }) => {
    const data = await expectJson(await report(api.member, { format: "json" }));
    expect(data).toMatchObject({ ...period, rules: "ch-arg" });
    expect(data.members).toHaveLength(1);
    const [member] = data.members;
    expect(member.memberId).toBe(org.ids.member);
    expect(member.days).toHaveLength(7);
    expect(member.days[0]).toMatchObject({
      date: "2033-03-07",
      start: "08:00",
      end: "17:15",
      workedMinutes: 510,
      breaks: [{ start: "12:00", end: "12:45" }],
      targetMinutes: 480,
      balanceMinutes: 30,
      issues: [],
    });
    expect(member.weeks).toEqual([
      expect.objectContaining({
        week: "2033-W10",
        workedMinutes: 990,
        targetMinutes: 2400,
      }),
    ]);
    expect(member.issues).toEqual([
      expect.objectContaining({
        kind: "break",
        date: "2033-03-08",
        reference: "Art. 15 ArG",
      }),
    ]);
    expect(member.totals).toMatchObject({ workedMinutes: 990, workedDays: 2 });

    // German rules need 30 minutes only after 6 hours too.
    const german = await expectJson(
      await report(api.member, { format: "json", rules: "de-arbzg" }),
    );
    expect(german.members[0].issues[0].reference).toBe("§ 4 ArbZG");
    const none = await expectJson(
      await report(api.member, { format: "json", rules: "none" }),
    );
    expect(none.members[0].issues).toEqual([]);
  });

  test("administrators see everyone, or one person", async ({ api }) => {
    const everyone = await expectJson(
      await report(api.admin, { format: "json" }),
    );
    const ids = everyone.members.map((m: { memberId: string }) => m.memberId);
    expect(ids).toEqual(
      expect.arrayContaining([org.ids.owner, org.ids.admin, org.ids.member]),
    );
    const one = await expectJson(
      await report(api.admin, { format: "json", memberId: org.ids.admin }),
    );
    expect(one.members.map((m: { memberId: string }) => m.memberId)).toEqual([
      org.ids.admin,
    ]);
    expect(one.members[0].totals.workedMinutes).toBe(120);
  });

  test("downloads PDF, Excel, CSV, iCalendar and HR-XML files", async ({
    api,
  }) => {
    const name = `work-hours-2033-03-07-to-2033-03-13-${org.ids.member}`;
    const expectFile = async (
      format: string,
      type: string,
      fileName: string,
    ) => {
      const response = await report(api.member, { format });
      expect(response.status()).toBe(200);
      const headers = response.headers();
      expect(headers["content-type"]).toBe(type);
      expect(headers["cache-control"]).toBe("private, no-store");
      expect(headers["content-disposition"]).toBe(
        `attachment; filename="${fileName}"`,
      );
      return response;
    };
    const pdf = await expectFile("pdf", "application/pdf", `${name}.pdf`);
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
    const xlsx = await expectFile(
      "xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      `${name}.xlsx`,
    );
    expect((await xlsx.body()).subarray(0, 2).toString()).toBe("PK");
    const csv = await expectFile(
      "csv",
      "text/csv; charset=utf-8",
      `${name}.csv`,
    );
    const lines = (await csv.text()).trim().split("\r\n");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain('"2033-03-07","08:00","12:00","240","PT4H"');
    const ics = await expectFile(
      "ics",
      "text/calendar; charset=utf-8",
      `${name}.ics`,
    );
    expect((await ics.text()).match(/BEGIN:VEVENT/g)).toHaveLength(3);
    const xml = await expectFile(
      "hr-xml",
      "application/xml; charset=utf-8",
      `${name}.xml`,
    );
    expect(await xml.text()).toContain(
      `<PersonID>${org.ids.member}</PersonID>`,
    );
    const zipped = await report(api.admin, { format: "hr-xml" });
    expect(zipped.headers()["content-type"]).toBe("application/zip");
  });

  test("needs a session and membership", async ({ api }) => {
    await expectError(
      await report(api.anonymous, { format: "json" }),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await report(api.outsider, { format: "json" }),
      404,
      "Organization not found.",
    );
  });

  test("team members only get their own hours", async ({ api }) => {
    await expectError(
      await report(api.member, { format: "pdf", memberId: org.ids.admin }),
      403,
      "Team members may only see their own time.",
    );
    // Naming themselves is fine.
    await expectJson(
      await report(api.member, { format: "json", memberId: org.ids.member }),
    );
  });

  test("checks the period and the person", async ({ api }) => {
    await expectError(
      await report(api.admin, { format: "json", from: "2033-02-30" }),
      400,
      "Choose valid dates.",
    );
    await expectError(
      await report(api.admin, {
        format: "json",
        from: "2033-03-13",
        to: "2033-03-07",
      }),
      400,
      "The start date must not be after the end date.",
    );
    await expectError(
      await report(api.admin, {
        format: "json",
        from: "2033-01-01",
        to: "2034-01-02",
      }),
      400,
      "Reports cover at most a year.",
    );
    await expectError(
      await report(api.admin, { format: "json", memberId: "nobody" }),
      404,
      "Team member not found.",
    );
  });

  test("rejects malformed queries", async ({ api }) => {
    const malformed: Record<string, string>[] = [
      { format: "docx" },
      { format: "json", rules: "fr" },
      { format: "json", from: "March" },
    ];
    for (const params of malformed)
      expect(
        (await report(api.admin, { format: "json", ...params })).status(),
      ).toBe(422);
    expect(
      (
        await api.admin.get(org.path("/time/report"), { format: "json" })
      ).status(),
    ).toBe(422);
  });
});
