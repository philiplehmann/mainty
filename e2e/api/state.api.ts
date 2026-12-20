import {
  type Client,
  type Clients,
  createOrg,
  expect,
  expectError,
  expectJson,
  loadState,
  newMember,
  type TestOrg,
  test,
  uid,
  weekdaySchedule,
} from "./fixtures";

type State = Awaited<ReturnType<typeof loadState>>;

type Member = State["team"][number];
type Absence = { id: string; memberId: string; note: string; status: string };

/** A day near today (UTC, as the server sees it) on an app weekday (0 = Monday). */
function dayNear(weekday: number, weeksAhead = 0) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + weeksAhead * 7);
  while ((date.getUTCDay() + 6) % 7 !== weekday)
    date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** A standalone task on weekdays, assigned to `memberIds` in turn. */
function newTask(memberIds: string[], overrides: Record<string, unknown> = {}) {
  return {
    id: uid("task"),
    title: "Water the plants",
    description: "",
    groupId: null,
    policy: {
      mode: "fixed",
      memberIds,
      rotationCycle: "week",
      anchorDate: "2020-01-06",
    },
    weekdays: [0, 1, 2, 3, 4],
    intervalWeeks: 1,
    startDate: "2020-01-06",
    time: null,
    ...overrides,
  };
}

/** An absence as submitted (the server adds the approval fields). */
function newAbsence(memberId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: uid("absence"),
    memberId,
    type: "vacation",
    startDate: "2030-03-04",
    endDate: "2030-03-04",
    startTime: null,
    endTime: null,
    note: "",
    ...overrides,
  };
}

/** Loads the current plan as the owner, applies `change` and submits it. */
async function save(
  api: Clients,
  org: TestOrg,
  change: (state: State) => State,
  client: Client = api.owner,
) {
  return client.put(org.path("/state"), change(await loadState(api, org)));
}

/**
 * Like `save`, for a team member: they submit only their own absences, as the
 * app does.
 */
function saveAsMember(
  api: Clients,
  org: TestOrg,
  change: (state: State) => State = (state) => state,
) {
  return save(
    api,
    org,
    (state) =>
      change({
        ...state,
        absences: state.absences.filter(
          (absence: Absence) => absence.memberId === org.ids.member,
        ),
      }),
    api.member,
  );
}

const mapMember = (
  state: State,
  id: string,
  change: (member: Member) => Member,
): State => ({
  ...state,
  team: state.team.map((member: Member) =>
    member.id === id ? change(member) : member,
  ),
});

const adminOnly =
  "Only administrators may change team or schedule configuration.";

test.describe("GET /api/orgs/:org/state", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "State Read Org");
  });

  test("needs a session and membership", async ({ api }) => {
    await expectError(
      await api.anonymous.get(org.path("/state")),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.get(org.path("/state")),
      404,
      "Organization not found.",
    );
    await expectError(
      await api.owner.get("/api/orgs/no-such-org-anywhere/state"),
      404,
      "Organization not found.",
    );
  });

  test("returns the plan and the viewer for each role", async ({ api }) => {
    for (const [client, role, teamMemberId] of [
      [api.owner, "owner", org.ids.owner],
      [api.admin, "admin", org.ids.admin],
      [api.member, "member", org.ids.member],
    ] as const) {
      const { state, viewer } = await expectJson(
        await client.get(org.path("/state")),
      );
      expect(viewer).toMatchObject({
        organizationId: org.id,
        organizationSlug: org.slug,
        organizationName: "State Read Org",
        teamMemberId,
        role,
        isAdmin: role !== "member",
        userId: expect.any(String),
        email: expect.any(String),
      });
      expect(state).toMatchObject({
        schemaVersion: 1,
        revision: expect.any(Number),
        groups: [],
        tasks: [],
        teams: [],
        occurrences: {},
      });
      expect(
        state.team.map(({ id, role, accountLinked }: Member) => ({
          id,
          role,
          accountLinked,
        })),
      ).toEqual(
        expect.arrayContaining([
          { id: org.ids.owner, role: "owner", accountLinked: true },
          { id: org.ids.admin, role: "admin", accountLinked: true },
          { id: org.ids.member, role: "member", accountLinked: true },
        ]),
      );
    }
  });

  test("blanks other people's absence notes for team members", async ({
    api,
  }) => {
    const adminAbsence = newAbsence(org.ids.admin, { note: "Doctor" });
    const memberAbsence = newAbsence(org.ids.member, { note: "Dentist" });
    const silent = newAbsence(org.ids.owner, { note: "" });
    await expectJson(
      await save(api, org, (state) => ({
        ...state,
        absences: [...state.absences, adminAbsence, memberAbsence, silent],
      })),
    );
    const notes = (absences: Absence[]) =>
      Object.fromEntries(
        absences
          .filter(({ id }) =>
            [adminAbsence.id, memberAbsence.id, silent.id].includes(id),
          )
          .map(({ id, note }) => [id, note]),
      );
    for (const client of [api.owner, api.admin]) {
      const { state } = await expectJson(await client.get(org.path("/state")));
      expect(notes(state.absences)).toEqual({
        [adminAbsence.id]: "Doctor",
        [memberAbsence.id]: "Dentist",
        [silent.id]: "",
      });
    }
    const { state } = await expectJson(
      await api.member.get(org.path("/state")),
    );
    expect(notes(state.absences)).toEqual({
      [adminAbsence.id]: "",
      [memberAbsence.id]: "Dentist",
      [silent.id]: "",
    });
    // The same goes for the state a team member's save returns.
    const saved = await expectJson(await saveAsMember(api, org));
    expect(saved.conflict).toBe(false);
    expect(notes(saved.state.absences)).toEqual({
      [adminAbsence.id]: "",
      [memberAbsence.id]: "Dentist",
      [silent.id]: "",
    });
    // The member's save did not touch the hidden notes.
    expect(notes((await loadState(api, org)).absences)).toEqual({
      [adminAbsence.id]: "Doctor",
      [memberAbsence.id]: "Dentist",
      [silent.id]: "",
    });
  });
});

test.describe("GET /api/orgs/:org/members/:memberId/summary", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  let memberId: string;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Summary Org");
    memberId = uid("hours");
    const schedule = {
      rules: [
        { ...weekdaySchedule().rules[0], startTime: "09:00", endTime: "17:00" },
      ],
      exceptions: [],
    };
    await expectJson(
      await api.owner.post(
        org.path("/team"),
        newMember({ id: memberId, name: "Hours" }),
      ),
    );
    await expectJson(
      await api.owner.put(org.path(`/team/${memberId}/schedule`), schedule),
    );
  });

  test("summarises holidays, scheduled hours and absence days", async ({
    api,
  }) => {
    // Monday to Sunday: five working days.
    const week = newAbsence(memberId, {
      startDate: "2030-01-07",
      endDate: "2030-01-13",
    });
    // Half of an 09:00–17:00 day.
    const half = newAbsence(memberId, {
      startDate: "2030-02-04",
      endDate: "2030-02-04",
      startTime: "09:00",
      endTime: "13:00",
    });
    // Sick leave isn't holiday; a Saturday is no working day.
    const sick = newAbsence(memberId, {
      type: "sick",
      startDate: "2030-03-04",
      endDate: "2030-03-05",
    });
    const weekend = newAbsence(memberId, {
      startDate: "2030-03-09",
      endDate: "2030-03-09",
    });
    // Another year's holiday doesn't count for 2030.
    const lastYear = newAbsence(memberId, {
      startDate: "2029-06-04",
      endDate: "2029-06-04",
    });
    await expectJson(
      await save(api, org, (state) => ({
        ...state,
        absences: [...state.absences, week, half, sick, weekend, lastYear],
      })),
    );
    for (const client of [api.owner, api.member]) {
      expect(
        await expectJson(
          await client.get(org.path(`/members/${memberId}/summary`), {
            today: "2030-06-01",
          }),
        ),
      ).toEqual({
        usedVacationDays: 5.5,
        scheduledWeeklyHours: 40,
        absenceDays: {
          [week.id]: 5,
          [half.id]: 0.5,
          [sick.id]: 2,
          [weekend.id]: 0,
          [lastYear.id]: 1,
        },
      });
    }
  });

  test("all-day schedules have no weekly hours", async ({ api }) => {
    expect(
      await expectJson(
        await api.member.get(org.path(`/members/${org.ids.member}/summary`), {
          today: "2030-06-01",
        }),
      ),
    ).toEqual({
      usedVacationDays: 0,
      scheduledWeeklyHours: null,
      absenceDays: {},
    });
    // Before the schedule starts, there is no pattern in effect.
    expect(
      await expectJson(
        await api.member.get(org.path(`/members/${org.ids.member}/summary`), {
          today: "2019-06-01",
        }),
      ),
    ).toMatchObject({ scheduledWeeklyHours: null });
  });

  test("rejects an invalid or missing date", async ({ api }) => {
    const path = org.path(`/members/${org.ids.member}/summary`);
    for (const today of ["2030-02-30", "tomorrow", "2030-1-01", ""])
      await expectError(
        await api.owner.get(path, { today }),
        400,
        "Invalid date.",
      );
    await expectError(await api.owner.get(path), 422);
  });

  test("an unknown member is 404", async ({ api }) => {
    await expectError(
      await api.owner.get(org.path("/members/nobody-here/summary"), {
        today: "2030-06-01",
      }),
      404,
      "Member not found.",
    );
  });

  test("needs a session and membership", async ({ api }) => {
    const path = org.path(`/members/${org.ids.member}/summary`);
    await expectError(
      await api.anonymous.get(path, { today: "2030-06-01" }),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.get(path, { today: "2030-06-01" }),
      404,
      "Organization not found.",
    );
  });
});

test.describe("GET /api/orgs/:org/plan", { tag: "@api" }, () => {
  let org: TestOrg;
  let task: ReturnType<typeof newTask>;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Plan Org");
    // Mondays from 7 January 2030, the member first, then the administrator.
    task = newTask([org.ids.member, org.ids.admin], {
      title: "Empty the bins",
      description: "Both of them",
      weekdays: [0],
      startDate: "2030-01-07",
      policy: {
        mode: "fixed",
        memberIds: [org.ids.member, org.ids.admin],
        rotationCycle: "week",
        anchorDate: "2030-01-07",
      },
    });
    await expectJson(
      await save(api, org, (state) => ({
        ...state,
        tasks: [task],
        absences: [
          newAbsence(org.ids.member, {
            type: "sick",
            startDate: "2030-01-14",
            endDate: "2030-01-14",
          }),
        ],
      })),
    );
  });

  test("plans the weeks from the Monday of the start date", async ({ api }) => {
    const { plan } = await expectJson(
      await api.member.get(org.path("/plan"), {
        start: "2030-01-09",
        weeks: 2,
      }),
    );
    expect(plan).toEqual([
      {
        id: `${task.id}:2030-01-07`,
        taskId: task.id,
        taskTitle: "Empty the bins",
        taskDescription: "Both of them",
        groupId: null,
        groupName: null,
        date: "2030-01-07",
        plannedMemberId: org.ids.member,
        assignedMemberId: org.ids.member,
        unavailableMemberId: null,
        absenceType: null,
        assignmentSource: "planned",
        completed: false,
      },
      {
        id: `${task.id}:2030-01-14`,
        taskId: task.id,
        taskTitle: "Empty the bins",
        taskDescription: "Both of them",
        groupId: null,
        groupName: null,
        date: "2030-01-14",
        plannedMemberId: org.ids.member,
        assignedMemberId: org.ids.admin,
        unavailableMemberId: org.ids.member,
        absenceType: "sick",
        assignmentSource: "absence",
        completed: false,
      },
    ]);
  });

  test("accepts 1 to 52 weeks", async ({ api }) => {
    const one = await expectJson(
      await api.owner.get(org.path("/plan"), { start: "2030-01-07", weeks: 1 }),
    );
    expect(one.plan.map(({ date }: { date: string }) => date)).toEqual([
      "2030-01-07",
    ]);
    const year = await expectJson(
      await api.owner.get(org.path("/plan"), {
        start: "2030-01-07",
        weeks: 52,
      }),
    );
    expect(year.plan).toHaveLength(52);
    // Before the task starts, nothing is planned.
    expect(
      await expectJson(
        await api.owner.get(org.path("/plan"), {
          start: "2029-01-07",
          weeks: 4,
        }),
      ),
    ).toEqual({ plan: [] });
  });

  test("rejects an invalid start date", async ({ api }) => {
    for (const start of ["2030-02-30", "soon", "2030/01/07", ""])
      await expectError(
        await api.owner.get(org.path("/plan"), { start, weeks: 2 }),
        400,
        "Invalid start date.",
      );
  });

  test("validates the query", async ({ api }) => {
    for (const params of [
      { start: "2030-01-07", weeks: 0 },
      { start: "2030-01-07", weeks: 53 },
      { start: "2030-01-07", weeks: 1.5 },
      { start: "2030-01-07", weeks: "many" },
      { start: "2030-01-07" },
      { weeks: 2 },
    ])
      await expectError(await api.owner.get(org.path("/plan"), params), 422);
  });

  test("needs a session and membership", async ({ api }) => {
    const params = { start: "2030-01-07", weeks: 1 };
    await expectError(
      await api.anonymous.get(org.path("/plan"), params),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.get(org.path("/plan"), params),
      404,
      "Organization not found.",
    );
  });
});

test.describe("PUT /api/orgs/:org/state", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "State Write Org");
  });

  test.describe("access", () => {
    test("needs a session and membership", async ({ api }) => {
      const state = await loadState(api, org);
      await expectError(
        await api.anonymous.put(org.path("/state"), state),
        401,
        "Sign in to use the planner.",
      );
      await expectError(
        await api.outsider.put(org.path("/state"), state),
        404,
        "Organization not found.",
      );
      // Nothing was saved.
      expect((await loadState(api, org)).revision).toBe(state.revision);
    });
  });

  test.describe("administrators", () => {
    test("save the plan and get the new revision back", async ({ api }) => {
      const before = await loadState(api, org);
      const extra = newMember({ name: "Saved Person", weeklyHours: 20.5 });
      const task = newTask([extra.id]);
      const team = {
        id: uid("team"),
        name: "Crew",
        shareAbsences: true,
        memberIds: [extra.id, org.ids.member],
      };
      const group = {
        id: uid("group"),
        name: "Kitchen",
        policy: {
          mode: "rotation",
          memberIds: [org.ids.member, extra.id],
          rotationCycle: "occurrence",
          anchorDate: "2020-01-06",
        },
      };
      const grouped = newTask([], {
        title: "Wipe the counters",
        groupId: group.id,
        policy: null,
        time: "08:30",
      });
      const body = await expectJson(
        await api.admin.put(org.path("/state"), {
          ...before,
          team: [
            ...before.team,
            { ...extra, accountLinked: false, role: "member" },
          ],
          groups: [...before.groups, group],
          tasks: [...before.tasks, task, grouped],
          teams: [...before.teams, team],
        }),
      );
      expect(body.conflict).toBe(false);
      expect(body.state.revision).toBe(before.revision + 1);
      const after = await loadState(api, org);
      expect(after.revision).toBe(before.revision + 1);
      expect(after.team).toContainEqual({
        ...extra,
        accountLinked: false,
        role: "member",
        avatarFileId: null,
        // New members have no public holiday region unless one is given.
        holidayCalendarId: null,
      });
      expect(after.groups).toContainEqual(group);
      expect(after.tasks).toContainEqual(task);
      expect(after.tasks).toContainEqual(grouped);
      expect(after.teams).toContainEqual({
        ...team,
        memberIds: [...team.memberIds].sort(),
      });
    });

    test("record approved absences, ignoring submitted approval fields", async ({
      api,
    }) => {
      const absence = newAbsence(org.ids.member, { note: "Trip" });
      const { state } = await expectJson(
        await save(
          api,
          org,
          (state) => ({
            ...state,
            absences: [
              ...state.absences,
              {
                ...absence,
                status: "rejected",
                reviewedBy: org.ids.member,
                reviewedAt: "2000-01-01T00:00:00.000Z",
              },
            ],
          }),
          api.admin,
        ),
      );
      const saved = state.absences.find(({ id }: Absence) => id === absence.id);
      expect(saved).toMatchObject({
        ...absence,
        status: "approved",
        reviewedBy: org.ids.admin,
        reviewedAt: expect.any(String),
      });
      expect(Date.now() - Date.parse(saved.reviewedAt)).toBeLessThan(60_000);
      // Editing keeps the decision.
      await expectJson(
        await save(api, org, (state) => ({
          ...state,
          absences: state.absences.map((item: Absence) =>
            item.id === absence.id
              ? { ...item, endDate: "2030-03-08", status: "pending" }
              : item,
          ),
        })),
      );
      expect(
        (await loadState(api, org)).absences.find(
          ({ id }: Absence) => id === absence.id,
        ),
      ).toMatchObject({
        endDate: "2030-03-08",
        status: "approved",
        reviewedBy: org.ids.admin,
      });
    });

    test("set occurrence assignments and completion", async ({ api }) => {
      const task = newTask([org.ids.member]);
      await expectJson(
        await save(api, org, (state) => ({
          ...state,
          tasks: [...state.tasks, task],
        })),
      );
      const key = `${task.id}:${dayNear(1)}`;
      await expectJson(
        await save(api, org, (state) => ({
          ...state,
          occurrences: {
            ...state.occurrences,
            [key]: { completed: true, assigneeOverrideId: org.ids.admin },
          },
        })),
      );
      expect((await loadState(api, org)).occurrences[key]).toEqual({
        completed: true,
        assigneeOverrideId: org.ids.admin,
      });
    });

    test("may change a linked member's email only in letter case", async ({
      api,
    }) => {
      await expectError(
        await save(api, org, (state) =>
          mapMember(state, org.ids.member, (member) => ({
            ...member,
            email: "someone-else@example.com",
          })),
        ),
        403,
        "A linked team member's email is locked to the verified account. Unlink the account first to change it.",
      );
      await expectError(
        await save(api, org, (state) =>
          mapMember(state, org.ids.admin, (member) => ({
            ...member,
            email: null,
          })),
        ),
        403,
        /email is locked to the verified account/,
      );
      await expectJson(
        await save(api, org, (state) =>
          mapMember(state, org.ids.member, (member) => ({
            ...member,
            email: "Member@Example.COM",
          })),
        ),
      );
      const member = (await loadState(api, org)).team.find(
        ({ id }: Member) => id === org.ids.member,
      );
      expect(member).toMatchObject({
        email: "member@example.com",
        accountLinked: true,
      });
    });

    test("may change an unlinked member's email", async ({ api }) => {
      const extra = newMember({ email: `${uid("old")}@example.com` });
      await expectJson(await api.admin.post(org.path("/team"), extra));
      const email = `${uid("new")}@example.com`;
      await expectJson(
        await save(api, org, (state) =>
          mapMember(state, extra.id, (member) => ({ ...member, email })),
        ),
      );
      expect(
        (await loadState(api, org)).team.find(
          ({ id }: Member) => id === extra.id,
        ),
      ).toMatchObject({ email, accountLinked: false });
    });

    test("the owner's email may change while they stay linked", async ({
      api,
    }) => {
      const own = await createOrg(api, "Owner Email Org");
      const ownerEmail = (await loadState(api, own)).team.find(
        ({ id }: Member) => id === own.ids.owner,
      ).email;
      const email = `${uid("boss")}@example.com`;
      await expectJson(
        await save(api, own, (state) =>
          mapMember(state, own.ids.owner, (member) => ({ ...member, email })),
        ),
      );
      expect(
        (await loadState(api, own)).team.find(
          ({ id }: Member) => id === own.ids.owner,
        ),
      ).toMatchObject({ email, accountLinked: true, role: "owner" });
      // Still linked, so the email can't be removed.
      await expectError(
        await save(api, own, (state) =>
          mapMember(state, own.ids.owner, (member) => ({
            ...member,
            email: null,
          })),
        ),
        400,
        /cannot be linked without an email address\.$/,
      );
      await expectJson(
        await save(api, own, (state) =>
          mapMember(state, own.ids.owner, (member) => ({
            ...member,
            email: ownerEmail,
          })),
        ),
      );
      await expectJson(await api.owner.delete(own.path()));
    });
  });

  test.describe("managed fields", () => {
    test("account links can't be set or cleared", async ({ api }) => {
      const message =
        "Account links are managed by verified sign-in and administrator unlinking.";
      await expectError(
        await save(api, org, (state) =>
          mapMember(state, org.ids.member, (member) => ({
            ...member,
            accountLinked: false,
          })),
        ),
        403,
        message,
      );
      await expectError(
        await save(api, org, (state) => ({
          ...state,
          team: [
            ...state.team,
            {
              ...newMember({ email: `${uid("x")}@example.com` }),
              accountLinked: true,
            },
          ],
        })),
        403,
        message,
      );
      // Team members get the same answer.
      await expectError(
        await saveAsMember(api, org, (state) =>
          mapMember(state, org.ids.member, (member) => ({
            ...member,
            accountLinked: false,
          })),
        ),
        403,
        message,
      );
    });

    test("roles can't change through the plan", async ({ api }) => {
      const message = "Roles change through the role and ownership settings.";
      await expectError(
        await save(api, org, (state) =>
          mapMember(state, org.ids.member, (member) => ({
            ...member,
            role: "admin",
          })),
        ),
        403,
        message,
      );
      await expectError(
        await save(api, org, (state) =>
          mapMember(state, org.ids.owner, (member) => ({
            ...member,
            role: "member",
          })),
        ),
        403,
        message,
      );
      await expectError(
        await save(api, org, (state) => ({
          ...state,
          team: [
            ...state.team,
            { ...newMember(), accountLinked: false, role: "owner" },
          ],
        })),
        403,
        message,
      );
      await expectError(
        await saveAsMember(api, org, (state) =>
          mapMember(state, org.ids.member, (member) => ({
            ...member,
            role: "owner",
          })),
        ),
        403,
        message,
      );
      // The role the plan already has is accepted.
      await expectJson(await save(api, org, (state) => state));
    });

    // Regression: `t.UnionEnum` filled a missing role with "owner", so the
    // save was refused with 403.
    test("leaving the role out keeps it", async ({ api }) => {
      await expectJson(
        await save(api, org, (state) => ({
          ...state,
          team: state.team.map(({ role: _role, ...member }: Member) => member),
        })),
      );
      const roles = Object.fromEntries(
        (await loadState(api, org)).team.map(({ id, role }: Member) => [
          id,
          role,
        ]),
      );
      expect(roles).toMatchObject({
        [org.ids.owner]: "owner",
        [org.ids.admin]: "admin",
        [org.ids.member]: "member",
      });
    });
  });

  test.describe("team members", () => {
    test("may not change team or schedule configuration", async ({ api }) => {
      const task = newTask([org.ids.member]);
      await expectJson(
        await save(api, org, (state) => ({
          ...state,
          tasks: [...state.tasks, task],
        })),
      );
      const changes: ((state: State) => State)[] = [
        (state) =>
          mapMember(state, org.ids.admin, (member) => ({
            ...member,
            name: "Renamed",
          })),
        (state) =>
          mapMember(state, org.ids.member, (member) => ({
            ...member,
            weeklyHours: 10,
          })),
        (state) =>
          mapMember(state, org.ids.member, (member) => ({
            ...member,
            schedule: { rules: [], exceptions: [] },
          })),
        (state) => ({
          ...state,
          team: [
            ...state.team,
            { ...newMember(), accountLinked: false, role: "member" },
          ],
        }),
        (state) => ({
          ...state,
          team: state.team.filter(({ id }: Member) => id !== org.ids.admin),
        }),
        (state) => ({
          ...state,
          tasks: state.tasks.map((item: { id: string }) =>
            item.id === task.id ? { ...item, title: "Mine now" } : item,
          ),
        }),
        (state) => ({
          ...state,
          groups: [
            {
              id: uid("group"),
              name: "Mine",
              policy: {
                mode: "fixed",
                memberIds: [org.ids.member],
                rotationCycle: "week",
                anchorDate: "2020-01-06",
              },
            },
          ],
        }),
        (state) => ({
          ...state,
          teams: [
            {
              id: uid("team"),
              name: "Mine",
              shareAbsences: false,
              memberIds: [org.ids.member],
            },
          ],
        }),
      ];
      for (const change of changes)
        await expectError(await saveAsMember(api, org, change), 403, adminOnly);
    });

    test("may only manage their own absences", async ({ api }) => {
      const others = newAbsence(org.ids.admin, { note: "Away" });
      await expectJson(
        await save(api, org, (state) => ({
          ...state,
          absences: [...state.absences, others],
        })),
      );
      const before = await loadState(api, org);
      await expectError(
        await saveAsMember(api, org, (state) => ({
          ...state,
          absences: [...state.absences, { ...others, note: "" }],
        })),
        403,
        "Team members may only manage their own absences.",
      );
      await expectError(
        await saveAsMember(api, org, (state) => ({
          ...state,
          absences: [...state.absences, newAbsence(org.ids.admin)],
        })),
        403,
        "Team members may only manage their own absences.",
      );
      await expectError(
        await saveAsMember(api, org, (state) => ({
          ...state,
          absences: [...state.absences, newAbsence(org.ids.member)],
        })),
        403,
        "Team members may not create absences through bulk state updates.",
      );
      // Taking over someone else's absence ID is no way around it either.
      await expectError(
        await saveAsMember(api, org, (state) => ({
          ...state,
          absences: [
            ...state.absences,
            { ...newAbsence(org.ids.member), id: others.id },
          ],
        })),
        403,
        "Team members may not create absences through bulk state updates.",
      );
      expect((await loadState(api, org)).revision).toBe(before.revision);
    });

    test("may edit and remove their own absences", async ({ api }) => {
      const own = newAbsence(org.ids.member, { note: "Holiday" });
      const other = newAbsence(org.ids.member);
      const admins = newAbsence(org.ids.admin, { note: "Hidden" });
      await expectJson(
        await save(api, org, (state) => ({
          ...state,
          absences: [...state.absences, own, other, admins],
        })),
      );
      const find = (state: State, id: string) =>
        state.absences.find((absence: Absence) => absence.id === id);
      // A new note keeps the approval.
      await expectJson(
        await saveAsMember(api, org, (state) => ({
          ...state,
          absences: state.absences.map((absence: Absence) =>
            absence.id === own.id ? { ...absence, note: "Beach" } : absence,
          ),
        })),
      );
      expect(find(await loadState(api, org), own.id)).toMatchObject({
        note: "Beach",
        status: "approved",
        reviewedBy: org.ids.owner,
      });
      // New dates send it back for review; the other absence is dropped.
      const { state } = await expectJson(
        await saveAsMember(api, org, (state) => ({
          ...state,
          absences: state.absences
            .filter((absence: Absence) => absence.id !== other.id)
            .map((absence: Absence) =>
              absence.id === own.id
                ? { ...absence, endDate: "2030-03-06", status: "approved" }
                : absence,
            ),
        })),
      );
      expect(find(state, own.id)).toMatchObject({
        endDate: "2030-03-06",
        status: "pending",
        reviewedBy: null,
        reviewedAt: null,
      });
      const after = await loadState(api, org);
      expect(find(after, own.id)).toMatchObject({ status: "pending" });
      expect(find(after, other.id)).toBeUndefined();
      // Other people's absences are kept, notes included.
      expect(find(after, admins.id)).toMatchObject({ note: "Hidden" });
    });

    test("may complete scheduled occurrences, but not assign or invent them", async ({
      api,
    }) => {
      const task = newTask([org.ids.member]);
      await expectJson(
        await save(api, org, (state) => ({
          ...state,
          tasks: [...state.tasks, task],
        })),
      );
      const monday = `${task.id}:${dayNear(0)}`;
      const tuesday = `${task.id}:${dayNear(1)}`;
      const nextMonday = `${task.id}:${dayNear(0, 1)}`;
      const withRecord = (key: string, record: object) => (state: State) => ({
        ...state,
        occurrences: { ...state.occurrences, [key]: record },
      });
      const unscheduled =
        "Team members may only mark scheduled occurrences as done.";
      for (const [key, record] of [
        // No such task on a Saturday.
        [`${task.id}:${dayNear(5)}`, { completed: true }],
        // No such task.
        [`no-such-task:${dayNear(0)}`, { completed: true }],
        // Nothing to record.
        [nextMonday, { completed: false }],
        [nextMonday, {}],
      ] as const)
        await expectError(
          await saveAsMember(api, org, withRecord(key, record)),
          403,
          unscheduled,
        );
      await expectError(
        await saveAsMember(
          api,
          org,
          withRecord(tuesday, {
            completed: true,
            assigneeOverrideId: org.ids.member,
          }),
        ),
        403,
        "Only administrators may change occurrence assignments.",
      );

      // Ticking off a real occurrence works, and so does unticking it.
      const done = await expectJson(
        await saveAsMember(api, org, withRecord(monday, { completed: true })),
      );
      expect(done.state.occurrences[monday]).toEqual({ completed: true });
      expect((await loadState(api, org)).occurrences[monday]).toEqual({
        completed: true,
      });
      await expectJson(
        await saveAsMember(api, org, withRecord(monday, { completed: false })),
      );
      expect((await loadState(api, org)).occurrences[monday]).toEqual({
        completed: false,
      });

      // An administrator's assignment can't be changed or dropped by a member.
      await expectJson(
        await save(
          api,
          org,
          withRecord(tuesday, { assigneeOverrideId: org.ids.admin }),
        ),
      );
      for (const change of [
        withRecord(tuesday, { assigneeOverrideId: org.ids.member }),
        withRecord(tuesday, { completed: true }),
        (state: State) => {
          const { [tuesday]: _dropped, ...occurrences } = state.occurrences;
          return { ...state, occurrences };
        },
      ])
        await expectError(
          await saveAsMember(api, org, change),
          403,
          "Only administrators may change occurrence assignments.",
        );
      // Completing it while keeping the assignment is fine.
      await expectJson(
        await saveAsMember(
          api,
          org,
          withRecord(tuesday, {
            completed: true,
            assigneeOverrideId: org.ids.admin,
          }),
        ),
      );
      expect((await loadState(api, org)).occurrences[tuesday]).toEqual({
        completed: true,
        assigneeOverrideId: org.ids.admin,
      });
    });
  });

  test.describe("revisions", () => {
    test("a stale or unknown revision is a conflict with the latest state", async ({
      api,
    }) => {
      const current = await loadState(api, org);
      await expectJson(await api.owner.put(org.path("/state"), current));
      const latest = await loadState(api, org);
      expect(latest.revision).toBe(current.revision + 1);
      for (const revision of [current.revision, latest.revision + 5]) {
        const body = await expectJson(
          await api.owner.put(org.path("/state"), {
            ...latest,
            revision,
            tasks: [newTask([org.ids.member])],
          }),
          409,
        );
        expect(body).toEqual({ conflict: true, state: latest });
      }
      expect(await loadState(api, org)).toEqual(latest);
    });

    test("a team member's conflict hides other people's notes", async ({
      api,
    }) => {
      const hidden = newAbsence(org.ids.admin, { note: "Private" });
      await expectJson(
        await save(api, org, (state) => ({
          ...state,
          absences: [...state.absences, hidden],
        })),
      );
      const body = await expectJson(
        await saveAsMember(api, org, (state) => ({
          ...state,
          revision: state.revision - 1,
        })),
        409,
      );
      expect(body.conflict).toBe(true);
      expect(body.state.revision).toBe((await loadState(api, org)).revision);
      expect(
        body.state.absences.find(({ id }: Absence) => id === hidden.id),
      ).toMatchObject({ note: "" });
    });
  });

  test.describe("validation", () => {
    test("saves names and text without surrounding spaces", async ({ api }) => {
      const task = newTask([org.ids.member], {
        title: "  Sweep  ",
        description: " daily ",
      });
      const teamId = uid("team");
      const absence = newAbsence(org.ids.member, { note: " back soon " });
      const { state } = await expectJson(
        await save(api, org, (current) => ({
          ...current,
          tasks: [...current.tasks, task],
          teams: [
            ...current.teams,
            { id: teamId, name: " Crew ", shareAbsences: false, memberIds: [] },
          ],
          absences: [...current.absences, absence],
        })),
      );
      expect(
        state.tasks.find(({ id }: { id: string }) => id === task.id),
      ).toMatchObject({ title: "Sweep", description: "daily" });
      expect(
        state.teams.find(({ id }: { id: string }) => id === teamId),
      ).toMatchObject({ name: "Crew" });
      expect(
        state.absences.find(({ id }: Absence) => id === absence.id),
      ).toMatchObject({ note: "back soon" });
    });

    test("refuses invalid plans with the reason", async ({ api }) => {
      const task = newTask([org.ids.member]);
      await expectJson(
        await save(api, org, (state) => ({
          ...state,
          tasks: [...state.tasks, task],
        })),
      );
      const member = (state: State) =>
        state.team.find(({ id }: Member) => id === org.ids.member);
      const withTeam = (state: State, ...extra: object[]) => ({
        ...state,
        team: [...state.team, ...extra],
      });
      const extra = () => ({
        ...newMember(),
        accountLinked: false,
        role: "member",
      });
      const policy = (memberIds: string[]) => ({
        mode: "fixed",
        memberIds,
        rotationCycle: "week",
        anchorDate: "2020-01-06",
      });
      const cases: [string, (state: State) => State, string | RegExp][] = [
        [
          "duplicate member IDs",
          (state) =>
            withTeam(
              state,
              state.team.find(({ id }: Member) => id === org.ids.admin),
            ),
          "Team member IDs must be unique.",
        ],
        [
          "a blank name",
          (state) => withTeam(state, { ...extra(), name: "   " }),
          "Every team member needs an ID and a name of 80 characters or fewer.",
        ],
        [
          "an invalid email",
          (state) =>
            withTeam(state, { ...extra(), name: "Bad", email: "not-an-email" }),
          "Team member “Bad” has an invalid email address.",
        ],
        [
          "a duplicate email",
          (state) =>
            withTeam(state, {
              ...extra(),
              email: member(state).email.toUpperCase(),
            }),
          "Team member email addresses must be unique.",
        ],
        [
          "weekly hours with three decimals",
          (state) =>
            withTeam(state, { ...extra(), name: "Odd", weeklyHours: 1.234 }),
          "Team member “Odd” needs weekly hours between 0 and 100 (at most two decimals).",
        ],
        [
          "holiday days with three decimals",
          (state) =>
            withTeam(state, { ...extra(), name: "Odd", vacationDays: 0.125 }),
          "Team member “Odd” needs holiday days between 0 and 365 (at most two decimals).",
        ],
        [
          "a schedule ending before it starts",
          (state) =>
            withTeam(state, {
              ...extra(),
              name: "Late",
              schedule: {
                rules: [
                  { ...weekdaySchedule().rules[0], endDate: "2019-01-01" },
                ],
                exceptions: [],
              },
            }),
          "Late's working pattern 1 must end on or after its start date.",
        ],
        [
          "a group with an unknown person",
          (state) => ({
            ...state,
            groups: [
              { id: uid("group"), name: "Ghosts", policy: policy(["ghost"]) },
            ],
          }),
          "Group “Ghosts” includes a person who is not in the team.",
        ],
        [
          "duplicate group IDs",
          (state) => {
            const group = {
              id: uid("group"),
              name: "Twin",
              policy: policy([org.ids.member]),
            };
            return { ...state, groups: [group, { ...group, name: "Other" }] };
          },
          "Task group IDs must be unique.",
        ],
        [
          "a blank group name",
          (state) => ({
            ...state,
            groups: [
              {
                id: uid("group"),
                name: "   ",
                policy: policy([org.ids.member]),
              },
            ],
          }),
          "Every task group needs a name of 100 characters or fewer.",
        ],
        [
          "an invalid policy anchor date",
          (state) => ({
            ...state,
            groups: [
              {
                id: uid("group"),
                name: "Anchor",
                policy: {
                  ...policy([org.ids.member]),
                  anchorDate: "2030-02-30",
                },
              },
            ],
          }),
          "Group “Anchor” has an invalid rotation start date.",
        ],
        [
          "duplicate task IDs",
          (state) => ({
            ...state,
            tasks: [...state.tasks, { ...task, title: "Copy" }],
          }),
          "Task IDs must be unique.",
        ],
        [
          "a blank task title",
          (state) => ({
            ...state,
            tasks: [
              ...state.tasks,
              newTask([org.ids.member], { title: "   " }),
            ],
          }),
          "Every task needs a title of 160 characters or fewer.",
        ],
        [
          "an impossible task start date",
          (state) => ({
            ...state,
            tasks: [
              ...state.tasks,
              newTask([org.ids.member], {
                title: "Mop",
                startDate: "2030-02-30",
              }),
            ],
          }),
          "Task “Mop” has an invalid start date.",
        ],
        [
          "a task in a missing group",
          (state) => ({
            ...state,
            tasks: [
              ...state.tasks,
              newTask([], { title: "Mop", groupId: "no-group", policy: null }),
            ],
          }),
          "Task “Mop” references a missing group.",
        ],
        [
          "a grouped task with its own policy",
          (state) => {
            const group = {
              id: uid("group"),
              name: "G",
              policy: policy([org.ids.member]),
            };
            return {
              ...state,
              groups: [...state.groups, group],
              tasks: [
                ...state.tasks,
                newTask([org.ids.member], { title: "Mop", groupId: group.id }),
              ],
            };
          },
          "Task “Mop” should inherit its group's assignment policy.",
        ],
        [
          "a standalone task without a policy",
          (state) => ({
            ...state,
            tasks: [
              ...state.tasks,
              newTask([], { title: "Mop", policy: null }),
            ],
          }),
          "Standalone task “Mop” needs an assignment policy.",
        ],
        [
          "a task assigned to an unknown person",
          (state) => ({
            ...state,
            tasks: [...state.tasks, newTask(["ghost"], { title: "Mop" })],
          }),
          "Task “Mop” includes a person who is not in the team.",
        ],
        [
          "duplicate team IDs",
          (state) => {
            const team = {
              id: uid("team"),
              name: "A",
              shareAbsences: false,
              memberIds: [],
            };
            return { ...state, teams: [team, { ...team, name: "B" }] };
          },
          "Team IDs must be unique.",
        ],
        [
          "a team with an unknown person",
          (state) => ({
            ...state,
            teams: [
              {
                id: uid("team"),
                name: "Ghosts",
                shareAbsences: false,
                memberIds: ["ghost"],
              },
            ],
          }),
          "Team “Ghosts” includes a person who is not in the team list.",
        ],
        [
          "a blank team name",
          (state) => ({
            ...state,
            teams: [
              {
                id: uid("team"),
                name: "  ",
                shareAbsences: false,
                memberIds: [],
              },
            ],
          }),
          "Every team needs a name of 100 characters or fewer.",
        ],
        [
          "duplicate absence IDs",
          (state) => {
            const absence = newAbsence(org.ids.member);
            return {
              ...state,
              absences: [...state.absences, absence, absence],
            };
          },
          "Absence IDs must be unique.",
        ],
        [
          "an absence of an unknown person",
          (state) => ({
            ...state,
            absences: [...state.absences, newAbsence("ghost")],
          }),
          "An absence references a person who is not in the team.",
        ],
        [
          "an absence ending before it starts",
          (state) => ({
            ...state,
            absences: [
              ...state.absences,
              newAbsence(org.ids.member, {
                startDate: "2030-03-05",
                endDate: "2030-03-04",
              }),
            ],
          }),
          "Absence dates are invalid or the end date is before the start date.",
        ],
        [
          "an impossible absence date",
          (state) => ({
            ...state,
            absences: [
              ...state.absences,
              newAbsence(org.ids.member, {
                startDate: "2030-02-30",
                endDate: "2030-03-04",
              }),
            ],
          }),
          "Absence dates are invalid or the end date is before the start date.",
        ],
        [
          "a partial-day absence with only a start time",
          (state) => ({
            ...state,
            absences: [
              ...state.absences,
              newAbsence(org.ids.member, { startTime: "09:00" }),
            ],
          }),
          "A partial-day absence needs both a start and end time (HH:MM), or neither for all day.",
        ],
        [
          "a partial-day absence ending before it starts",
          (state) => ({
            ...state,
            absences: [
              ...state.absences,
              newAbsence(org.ids.member, {
                startTime: "12:00",
                endTime: "09:00",
              }),
            ],
          }),
          "A partial-day absence must end after it starts.",
        ],
        [
          "an occurrence of a missing task",
          (state) => ({
            ...state,
            occurrences: {
              ...state.occurrences,
              [`no-task:${dayNear(0)}`]: { completed: true },
            },
          }),
          "An occurrence references a task that no longer exists.",
        ],
        [
          "an occurrence on an impossible date",
          (state) => ({
            ...state,
            occurrences: {
              ...state.occurrences,
              [`${task.id}:2026-02-30`]: { completed: true },
            },
          }),
          "An occurrence has an invalid date.",
        ],
        [
          "an occurrence assigned to an unknown person",
          (state) => ({
            ...state,
            occurrences: {
              ...state.occurrences,
              [`${task.id}:${dayNear(0)}`]: { assigneeOverrideId: "ghost" },
            },
          }),
          "An occurrence override references a person who is not in the team.",
        ],
        [
          "a new occurrence far in the past",
          (state) => ({
            ...state,
            occurrences: {
              ...state.occurrences,
              [`${task.id}:2020-01-06`]: { completed: true },
            },
          }),
          "Occurrences can only be recorded within two years of today.",
        ],
        [
          "a new occurrence far in the future",
          (state) => ({
            ...state,
            occurrences: {
              ...state.occurrences,
              [`${task.id}:2035-01-01`]: { completed: true },
            },
          }),
          "Occurrences can only be recorded within two years of today.",
        ],
        [
          "removing the owner",
          (state) => ({
            ...state,
            team: state.team.filter(({ id }: Member) => id !== org.ids.owner),
          }),
          /owns this organization and cannot be removed\.$/,
        ],
        [
          "deactivating the owner",
          (state) =>
            mapMember(state, org.ids.owner, (owner) => ({
              ...owner,
              active: false,
            })),
          /owns this organization and cannot be deactivated\.$/,
        ],
      ];
      const before = (await loadState(api, org)).revision;
      for (const [label, change, message] of cases) {
        const response = await save(api, org, change);
        await test.step(label, () => expectError(response, 400, message));
      }
      expect((await loadState(api, org)).revision).toBe(before);
    });

    test("refuses IDs another organization uses", async ({ api }) => {
      const { organization } = await expectJson(
        await api.owner.post("/api/orgs", { name: "ID Holder" }),
      );
      const taken = uid("taken");
      await expectJson(
        await api.owner.post(
          `/api/orgs/${organization.slug}/team`,
          newMember({ id: taken }),
        ),
      );
      await expectError(
        await save(api, org, (state) => ({
          ...state,
          team: [
            ...state.team,
            {
              ...newMember({ id: taken }),
              accountLinked: false,
              role: "member",
            },
          ],
        })),
        400,
        `The ID “${taken}” is already in use.`,
      );
      await expectJson(
        await api.owner.delete(`/api/orgs/${organization.slug}`),
      );
    });

    test("keeps people with tracked time on the roster", async ({ api }) => {
      const tracked = newMember({ name: "Tracked" });
      await expectJson(await api.owner.post(org.path("/team"), tracked));
      await expectJson(
        await api.admin.post(org.path("/time"), {
          id: uid("entry"),
          memberId: tracked.id,
          date: "2026-01-05",
          startTime: "09:00",
          endTime: "10:00",
          comment: "",
        }),
      );
      await expectError(
        await save(api, org, (state) => ({
          ...state,
          team: state.team.filter(({ id }: Member) => id !== tracked.id),
        })),
        400,
        "Tracked has tracked time or expenses. Deactivate them instead of removing them.",
      );
      // Deactivating works.
      await expectJson(
        await save(api, org, (state) =>
          mapMember(state, tracked.id, (member) => ({
            ...member,
            active: false,
          })),
        ),
      );
      // People without records can be removed.
      const untracked = newMember();
      await expectJson(await api.owner.post(org.path("/team"), untracked));
      await expectJson(
        await save(api, org, (state) => ({
          ...state,
          team: state.team.filter(({ id }: Member) => id !== untracked.id),
        })),
      );
      expect(
        (await loadState(api, org)).team.map(({ id }: Member) => id),
      ).not.toContain(untracked.id);
    });

    test("checks the request against the schema", async ({ api }) => {
      const state = await loadState(api, org);
      const member = state.team[0];
      const bodies: [string, unknown][] = [
        ["an empty body", {}],
        ["a missing team", { ...state, team: undefined }],
        ["another schema version", { ...state, schemaVersion: 2 }],
        ["a negative revision", { ...state, revision: -1 }],
        ["a fractional revision", { ...state, revision: 1.5 }],
        ["a revision as an object", { ...state, revision: { value: 1 } }],
        ["an empty member name", { ...state, team: [{ ...member, name: "" }] }],
        [
          "a member name over 80 characters",
          { ...state, team: [{ ...member, name: "x".repeat(81) }] },
        ],
        [
          "a missing accountLinked",
          { ...state, team: [{ ...member, accountLinked: undefined }] },
        ],
        ["an unknown role", { ...state, team: [{ ...member, role: "boss" }] }],
        [
          "weekly hours over 100",
          { ...state, team: [{ ...member, weeklyHours: 101 }] },
        ],
        [
          "negative holiday days",
          { ...state, team: [{ ...member, vacationDays: -1 }] },
        ],
        [
          "a task title over 160 characters",
          {
            ...state,
            tasks: [newTask([member.id], { title: "x".repeat(161) })],
          },
        ],
        [
          "a task weekday of 7",
          { ...state, tasks: [newTask([member.id], { weekdays: [7] })] },
        ],
        [
          "duplicate task weekdays",
          { ...state, tasks: [newTask([member.id], { weekdays: [1, 1] })] },
        ],
        [
          "a task repeating every 53 weeks",
          { ...state, tasks: [newTask([member.id], { intervalWeeks: 53 })] },
        ],
        [
          "a task time of 24:00",
          { ...state, tasks: [newTask([member.id], { time: "24:00" })] },
        ],
        [
          "a task start date in another format",
          {
            ...state,
            tasks: [newTask([member.id], { startDate: "06.01.2020" })],
          },
        ],
        ["a policy without people", { ...state, tasks: [newTask([])] }],
        [
          "an unknown assignment mode",
          {
            ...state,
            tasks: [
              newTask([member.id], {
                policy: {
                  mode: "random",
                  memberIds: [member.id],
                  rotationCycle: "week",
                  anchorDate: "2020-01-06",
                },
              }),
            ],
          },
        ],
        [
          "a team listing a person twice",
          {
            ...state,
            teams: [
              {
                id: uid("team"),
                name: "Twice",
                shareAbsences: false,
                memberIds: [member.id, member.id],
              },
            ],
          },
        ],
        [
          "an empty group name",
          {
            ...state,
            groups: [
              {
                id: uid("group"),
                name: "",
                policy: {
                  mode: "fixed",
                  memberIds: [member.id],
                  rotationCycle: "week",
                  anchorDate: "2020-01-06",
                },
              },
            ],
          },
        ],
        [
          "an unknown absence type",
          { ...state, absences: [newAbsence(member.id, { type: "holiday" })] },
        ],
        [
          "an absence note over 180 characters",
          {
            ...state,
            absences: [newAbsence(member.id, { note: "x".repeat(181) })],
          },
        ],
        [
          "an absence end time of 25:00",
          {
            ...state,
            absences: [
              newAbsence(member.id, { startTime: "09:00", endTime: "25:00" }),
            ],
          },
        ],
        [
          "an occurrence completed flag as text",
          {
            ...state,
            occurrences: { [`some-task:${dayNear(0)}`]: { completed: "yes" } },
          },
        ],
        [
          "more than 200 team members",
          {
            ...state,
            team: Array.from({ length: 201 }, () => ({
              ...newMember(),
              accountLinked: false,
            })),
          },
        ],
      ];
      for (const [label, body] of bodies) {
        const response = await api.owner.put(
          org.path("/state"),
          body as Record<string, unknown>,
        );
        await test.step(label, () => expectError(response, 422));
      }
      expect((await loadState(api, org)).revision).toBe(state.revision);
    });

    // Regression: keys not matching "<taskId>:<date>" used to pass validation.
    test("occurrence keys must end in a date", async ({ api }) => {
      const state = await loadState(api, org);
      await expectError(
        await api.owner.put(org.path("/state"), {
          ...state,
          occurrences: { "some-task": { completed: true } },
        }),
        422,
      );
    });
  });
});
