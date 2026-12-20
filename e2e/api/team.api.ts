import {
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

type Member = { id: string; [field: string]: unknown };

const findMember = (team: Member[], id: string) =>
  team.find((member) => member.id === id);

/** Tuesdays and Thursdays, 08:00–12:00, with a day off and a long day. */
function partTimeSchedule() {
  return {
    rules: [
      {
        id: "mornings",
        weekdays: [1, 3],
        startTime: "08:00",
        endTime: "12:00",
        intervalWeeks: 1,
        startDate: "2030-01-01",
        endDate: "2030-12-31",
      },
    ],
    exceptions: [
      { date: "2030-02-05", working: false, startTime: null, endTime: null },
      {
        date: "2030-02-06",
        working: true,
        startTime: "14:00",
        endTime: "24:00",
      },
    ],
  };
}

const rule = weekdaySchedule().rules[0];

/** Schedules the request schema refuses. */
const invalidSchedules: [string, unknown][] = [
  ["no rules", { exceptions: [] }],
  ["no exceptions", { rules: [] }],
  [
    "a rule without weekdays",
    { rules: [{ ...rule, weekdays: [] }], exceptions: [] },
  ],
  ["a weekday of 7", { rules: [{ ...rule, weekdays: [7] }], exceptions: [] }],
  [
    "duplicate weekdays",
    { rules: [{ ...rule, weekdays: [1, 1] }], exceptions: [] },
  ],
  [
    "a start time of 25:00",
    {
      rules: [{ ...rule, startTime: "25:00", endTime: "26:00" }],
      exceptions: [],
    },
  ],
  [
    "an interval of 0 weeks",
    { rules: [{ ...rule, intervalWeeks: 0 }], exceptions: [] },
  ],
  [
    "an interval of 53 weeks",
    { rules: [{ ...rule, intervalWeeks: 53 }], exceptions: [] },
  ],
  [
    "a start date in another format",
    { rules: [{ ...rule, startDate: "06.01.2020" }], exceptions: [] },
  ],
  ["an empty rule ID", { rules: [{ ...rule, id: "" }], exceptions: [] }],
  [
    "more than 20 rules",
    {
      rules: Array.from({ length: 21 }, (_, index) => ({
        ...rule,
        id: `r${index}`,
      })),
      exceptions: [],
    },
  ],
  [
    "an exception without a working flag",
    {
      rules: [],
      exceptions: [{ date: "2030-01-01", startTime: null, endTime: null }],
    },
  ],
  [
    "an exception date in another format",
    {
      rules: [],
      exceptions: [
        { date: "2030-1-1", working: false, startTime: null, endTime: null },
      ],
    },
  ],
];

/** Schedules that pass the schema but not the plan's validation. */
function scheduleErrors(name: string): [string, unknown, string][] {
  return [
    [
      "duplicate rule IDs",
      { rules: [rule, { ...rule, weekdays: [5] }], exceptions: [] },
      `${name}'s working pattern 2 needs a unique ID.`,
    ],
    [
      "a rule ending before it starts",
      { rules: [{ ...rule, endDate: "2019-12-31" }], exceptions: [] },
      `${name}'s working pattern 1 must end on or after its start date.`,
    ],
    [
      "an impossible start date",
      { rules: [{ ...rule, startDate: "2030-02-30" }], exceptions: [] },
      `${name}'s working pattern 1 has an invalid start date.`,
    ],
    [
      "a start time without an end time",
      { rules: [{ ...rule, startTime: "09:00" }], exceptions: [] },
      `${name}'s working pattern 1 needs both a start and end time (HH:MM), or neither for all day.`,
    ],
    [
      "hours ending before they start",
      {
        rules: [{ ...rule, startTime: "17:00", endTime: "09:00" }],
        exceptions: [],
      },
      `${name}'s working pattern 1 must end after it starts.`,
    ],
    [
      "a duplicate calendar date",
      {
        rules: [],
        exceptions: [
          {
            date: "2030-01-01",
            working: false,
            startTime: null,
            endTime: null,
          },
          { date: "2030-01-01", working: true, startTime: null, endTime: null },
        ],
      },
      `${name} has an invalid or duplicate calendar date.`,
    ],
    [
      "hours on a day off",
      {
        rules: [],
        exceptions: [
          {
            date: "2030-01-01",
            working: false,
            startTime: "09:00",
            endTime: "12:00",
          },
        ],
      },
      `${name}'s calendar entry on 2030-01-01 cannot have hours on a day off.`,
    ],
  ];
}

test.describe("POST /api/orgs/:org/team", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Team Add Org");
  });

  test("administrators add unlinked team members", async ({ api }) => {
    for (const client of [api.owner, api.admin]) {
      const before = await loadState(api, org);
      const member = newMember({
        name: "New Person",
        email: `${uid("new")}@example.com`,
        weeklyHours: 12.5,
        vacationDays: null,
        active: false,
      });
      const body = await expectJson(
        await client.post(org.path("/team"), member),
      );
      expect(body.conflict).toBe(false);
      expect(body.state.revision).toBe(before.revision + 1);
      const expected = {
        ...member,
        accountLinked: false,
        role: "member",
        avatarFileId: null,
        // New members have no public holiday region unless one is given.
        holidayCalendarId: null,
      };
      expect(findMember(body.state.team, member.id)).toEqual(expected);
      expect(findMember((await loadState(api, org)).team, member.id)).toEqual(
        expected,
      );
    }
  });

  test("stores emails in lower case", async ({ api }) => {
    const email = `${uid("Mixed")}@Example.COM`;
    const member = newMember({ email });
    await expectJson(await api.owner.post(org.path("/team"), member));
    expect(
      findMember((await loadState(api, org)).team, member.id),
    ).toMatchObject({
      email: email.toLowerCase(),
    });
  });

  test("team members may not add people", async ({ api }) => {
    const member = newMember();
    await expectError(
      await api.member.post(org.path("/team"), member),
      403,
      "Only organization administrators may add team members.",
    );
    expect(
      findMember((await loadState(api, org)).team, member.id),
    ).toBeUndefined();
  });

  test("needs a session and membership", async ({ api }) => {
    await expectError(
      await api.anonymous.post(org.path("/team"), newMember()),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.post(org.path("/team"), newMember()),
      404,
      "Organization not found.",
    );
  });

  test("refuses IDs and emails already in use", async ({ api }) => {
    const member = newMember({ email: `${uid("dup")}@example.com` });
    await expectJson(await api.owner.post(org.path("/team"), member));
    await expectError(
      await api.owner.post(org.path("/team"), newMember({ id: member.id })),
      400,
      "Team member IDs must be unique.",
    );
    await expectError(
      await api.owner.post(
        org.path("/team"),
        newMember({ email: (member.email as string).toUpperCase() }),
      ),
      400,
      "Team member email addresses must be unique.",
    );
    // IDs are global: another organization's ID can't be reused.
    const { organization } = await expectJson(
      await api.owner.post("/api/orgs", { name: "Team ID Holder" }),
    );
    await expectError(
      await api.owner.post(
        `/api/orgs/${organization.slug}/team`,
        newMember({ id: member.id }),
      ),
      400,
      `The ID “${member.id}” is already in use.`,
    );
    await expectJson(await api.owner.delete(`/api/orgs/${organization.slug}`));
  });

  test("saves the name and email without surrounding spaces", async ({
    api,
  }) => {
    const member = newMember({ name: "  Padded  " });
    const body = await expectJson(
      await api.owner.post(org.path("/team"), member),
    );
    expect(findMember(body.state.team, member.id)).toMatchObject({
      name: "Padded",
    });
  });

  test("refuses entries the plan's validation rejects", async ({ api }) => {
    const cases: [string, object, string][] = [
      [
        "a blank name",
        { name: "   " },
        "Every team member needs an ID and a name of 80 characters or fewer.",
      ],
      [
        // IDs aren't free text: they are refused, not trimmed.
        "an ID with surrounding spaces",
        { id: ` ${uid("pad")}` },
        "Every team member needs an ID and a name of 80 characters or fewer.",
      ],
      [
        "an invalid email",
        { name: "Mailless", email: "not an email" },
        "Team member “Mailless” has an invalid email address.",
      ],
      [
        "weekly hours with three decimals",
        { name: "Odd", weeklyHours: 7.125 },
        "Team member “Odd” needs weekly hours between 0 and 100 (at most two decimals).",
      ],
      [
        "holiday days with three decimals",
        { name: "Odd", vacationDays: 20.001 },
        "Team member “Odd” needs holiday days between 0 and 365 (at most two decimals).",
      ],
    ];
    for (const [label, overrides, message] of cases) {
      const response = await api.owner.post(
        org.path("/team"),
        newMember(overrides),
      );
      await test.step(label, () => expectError(response, 400, message));
    }
    for (const [label, schedule, message] of scheduleErrors("Scheduled")) {
      const response = await api.owner.post(org.path("/team"), {
        ...newMember({ name: "Scheduled" }),
        schedule,
      });
      await test.step(label, () => expectError(response, 400, message));
    }
  });

  test("validates the request", async ({ api }) => {
    const valid = newMember();
    const { id: _id, ...withoutId } = valid;
    const { name: _name, ...withoutName } = valid;
    const { schedule: _schedule, ...withoutSchedule } = valid;
    const bodies: [string, unknown][] = [
      ["an empty body", {}],
      ["no ID", withoutId],
      ["no name", withoutName],
      ["no schedule", withoutSchedule],
      ["an empty ID", { ...valid, id: "" }],
      ["an ID over 120 characters", { ...valid, id: "x".repeat(121) }],
      ["an empty name", { ...valid, name: "" }],
      ["a name over 80 characters", { ...valid, name: "x".repeat(81) }],
      ["an email under 3 characters", { ...valid, email: "a@" }],
      [
        "an email over 254 characters",
        { ...valid, email: `${"x".repeat(250)}@x.io` },
      ],
      ["active as text", { ...valid, active: "yes" }],
      ["weekly hours over 100", { ...valid, weeklyHours: 100.5 }],
      ["negative weekly hours", { ...valid, weeklyHours: -1 }],
      ["holiday days over 365", { ...valid, vacationDays: 366 }],
      ["holiday days as text", { ...valid, vacationDays: "many" }],
      ...invalidSchedules.map(([label, schedule]): [string, unknown] => [
        `a schedule with ${label}`,
        { ...valid, schedule },
      ]),
    ];
    for (const [label, body] of bodies) {
      const response = await api.owner.post(
        org.path("/team"),
        body as Record<string, unknown>,
      );
      await test.step(label, () => expectError(response, 422));
    }
    expect(
      findMember((await loadState(api, org)).team, valid.id),
    ).toBeUndefined();
  });
});

test.describe("PUT /api/orgs/:org/team/:memberId/schedule", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Team Schedule Org");
  });

  test("administrators set anyone's schedule", async ({ api }) => {
    for (const [client, memberId] of [
      [api.owner, org.ids.admin],
      [api.admin, org.ids.member],
      [api.admin, org.ids.owner],
    ] as const) {
      const before = await loadState(api, org);
      const schedule = partTimeSchedule();
      const body = await expectJson(
        await client.put(org.path(`/team/${memberId}/schedule`), schedule),
      );
      expect(body.conflict).toBe(false);
      expect(body.state.revision).toBe(before.revision + 1);
      expect(findMember(body.state.team, memberId)).toMatchObject({ schedule });
      expect(
        findMember((await loadState(api, org)).team, memberId),
      ).toMatchObject({
        schedule,
      });
    }
    // An empty schedule is allowed too.
    await expectJson(
      await api.owner.put(org.path(`/team/${org.ids.admin}/schedule`), {
        rules: [],
        exceptions: [],
      }),
    );
    expect(
      findMember((await loadState(api, org)).team, org.ids.admin),
    ).toMatchObject({
      schedule: { rules: [], exceptions: [] },
    });
  });

  test("team members set only their own schedule", async ({ api }) => {
    const schedule = partTimeSchedule();
    const body = await expectJson(
      await api.member.put(
        org.path(`/team/${org.ids.member}/schedule`),
        schedule,
      ),
    );
    expect(findMember(body.state.team, org.ids.member)).toMatchObject({
      schedule,
    });
    expect(
      findMember((await loadState(api, org)).team, org.ids.member),
    ).toMatchObject({
      schedule,
    });
    const before = await loadState(api, org);
    for (const memberId of [org.ids.admin, org.ids.owner, "no-such-member"])
      await expectError(
        await api.member.put(
          org.path(`/team/${memberId}/schedule`),
          weekdaySchedule(),
        ),
        403,
        "Team members may only change their own working schedule.",
      );
    expect(await loadState(api, org)).toEqual(before);
  });

  test("a team member's response hides other people's absence notes", async ({
    api,
  }) => {
    const state = await loadState(api, org);
    const absence = {
      id: uid("absence"),
      memberId: org.ids.admin,
      type: "sick",
      startDate: "2030-05-06",
      endDate: "2030-05-06",
      startTime: null,
      endTime: null,
      note: "Flu",
    };
    await expectJson(
      await api.owner.put(org.path("/state"), {
        ...state,
        absences: [...state.absences, absence],
      }),
    );
    const body = await expectJson(
      await api.member.put(
        org.path(`/team/${org.ids.member}/schedule`),
        weekdaySchedule(),
      ),
    );
    expect(
      body.state.absences.find(({ id }: { id: string }) => id === absence.id),
    ).toMatchObject({ note: "" });
    const admins = await expectJson(
      await api.admin.put(
        org.path(`/team/${org.ids.member}/schedule`),
        weekdaySchedule(),
      ),
    );
    expect(
      admins.state.absences.find(({ id }: { id: string }) => id === absence.id),
    ).toMatchObject({ note: "Flu" });
  });

  test("an unknown member is 404", async ({ api }) => {
    await expectError(
      await api.admin.put(
        org.path("/team/no-such-member/schedule"),
        weekdaySchedule(),
      ),
      404,
      "Team member not found.",
    );
  });

  test("needs a session and membership", async ({ api }) => {
    const path = org.path(`/team/${org.ids.member}/schedule`);
    await expectError(
      await api.anonymous.put(path, weekdaySchedule()),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.put(path, weekdaySchedule()),
      404,
      "Organization not found.",
    );
  });

  test("refuses schedules the plan's validation rejects", async ({ api }) => {
    const name = findMember((await loadState(api, org)).team, org.ids.member)
      ?.name as string;
    const before = await loadState(api, org);
    for (const [label, schedule, message] of scheduleErrors(name)) {
      const response = await api.member.put(
        org.path(`/team/${org.ids.member}/schedule`),
        schedule as Record<string, unknown>,
      );
      await test.step(label, () => expectError(response, 400, message));
    }
    expect((await loadState(api, org)).revision).toBe(before.revision);
  });

  test("validates the request", async ({ api }) => {
    const before = await loadState(api, org);
    for (const [label, schedule] of invalidSchedules) {
      const response = await api.owner.put(
        org.path(`/team/${org.ids.member}/schedule`),
        schedule as Record<string, unknown>,
      );
      await test.step(label, () => expectError(response, 422));
    }
    expect((await loadState(api, org)).revision).toBe(before.revision);
  });
});

test.describe("POST /api/orgs/:org/team/:memberId/unlink", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Team Unlink Org");
  });

  test("unlinks a member's account until their next session check", async ({
    api,
  }) => {
    // A throwaway organization, since the member loses access to it.
    const target = await createOrg(api, "Unlink Target Org");
    const paymentPath = target.path(
      `/members/${target.ids.member}/payment-details`,
    );
    await expectJson(
      await api.member.put(paymentPath, {
        iban: "DE89370400440532013000",
        bic: null,
        street: null,
        postalCode: null,
        town: "Berlin",
        country: "DE",
      }),
    );
    const before = await loadState(api, target);
    const body = await expectJson(
      await api.admin.post(target.path(`/team/${target.ids.member}/unlink`)),
    );
    expect(body.state.revision).toBe(before.revision + 1);
    expect(findMember(body.state.team, target.ids.member)).toMatchObject({
      accountLinked: false,
      email: "member@example.com",
    });
    // The bank account was the person's: whoever is linked next can't see it.
    expect(await expectJson(await api.admin.get(paymentPath))).toEqual({
      details: null,
    });
    // Unlinking someone without an account succeeds and changes nothing else.
    const loose = newMember();
    await expectJson(await api.owner.post(target.path("/team"), loose));
    const again = await expectJson(
      await api.owner.post(target.path(`/team/${loose.id}/unlink`)),
    );
    expect(findMember(again.state.team, loose.id)).toMatchObject({
      accountLinked: false,
    });
    // The verified email links the entry again at the next session check.
    const session = await expectJson(await api.member.get("/api/session"));
    expect(session.organizations).toContainEqual(
      expect.objectContaining({
        id: target.id,
        teamMemberId: target.ids.member,
      }),
    );
    expect(
      findMember((await loadState(api, target)).team, target.ids.member),
    ).toMatchObject({ accountLinked: true });
    await expectJson(await api.owner.delete(target.path()));
  });

  test("the owner's account can't be unlinked", async ({ api }) => {
    for (const client of [api.owner, api.admin])
      await expectError(
        await client.post(org.path(`/team/${org.ids.owner}/unlink`)),
        400,
        "Transfer ownership before unlinking the owner's account.",
      );
    expect(
      findMember((await loadState(api, org)).team, org.ids.owner),
    ).toMatchObject({
      accountLinked: true,
    });
  });

  test("an unknown member is 404", async ({ api }) => {
    await expectError(
      await api.admin.post(org.path("/team/no-such-member/unlink")),
      404,
      "Team member not found.",
    );
    // Another organization's member is unknown here too.
    const other = await createOrg(api, "Unlink Other Org");
    await expectError(
      await api.admin.post(org.path(`/team/${other.ids.member}/unlink`)),
      404,
      "Team member not found.",
    );
    expect(
      findMember((await loadState(api, other)).team, other.ids.member),
    ).toMatchObject({
      accountLinked: true,
    });
    await expectJson(await api.owner.delete(other.path()));
  });

  test("team members may not unlink accounts", async ({ api }) => {
    for (const memberId of [org.ids.member, org.ids.admin])
      await expectError(
        await api.member.post(org.path(`/team/${memberId}/unlink`)),
        403,
        "Only organization administrators may unlink team accounts.",
      );
    expect(
      findMember((await loadState(api, org)).team, org.ids.admin),
    ).toMatchObject({
      accountLinked: true,
    });
  });

  test("needs a session and membership", async ({ api }) => {
    const path = org.path(`/team/${org.ids.member}/unlink`);
    await expectError(
      await api.anonymous.post(path),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.post(path),
      404,
      "Organization not found.",
    );
  });
});
