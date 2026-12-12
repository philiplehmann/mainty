import {
  type Clients,
  createOrg,
  expect,
  expectError,
  expectJson,
  loadState,
  type TestOrg,
  test,
  uid,
} from "./fixtures";

type Absence = {
  id: string;
  memberId: string;
  type: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  note: string;
  status: "pending" | "approved" | "rejected";
  reviewedBy: string | null;
  reviewedAt: string | null;
};

type AbsenceMessage = {
  id: string;
  absenceId: string;
  authorMemberId: string;
  authorName: string;
  body: string;
  createdAt: string;
};

const isoTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** An absence as `POST /absences` takes it, far in the future. */
function newAbsence(
  memberId: string,
  overrides: Partial<
    Omit<Absence, "status" | "reviewedBy" | "reviewedAt">
  > = {},
) {
  return {
    id: uid("absence"),
    memberId,
    type: "vacation",
    startDate: "2031-03-03",
    endDate: "2031-03-07",
    startTime: null as string | null,
    endTime: null as string | null,
    note: "",
    ...overrides,
  };
}

function findAbsence(state: { absences: Absence[] }, id: string) {
  return state.absences.find((absence) => absence.id === id);
}

/** The absence as stored, read back through the owner's state. */
async function storedAbsence(api: Clients, org: TestOrg, id: string) {
  return findAbsence(await loadState(api, org), id);
}

/** Records an absence through the API and returns it as stored. */
async function addAbsence(
  api: Clients,
  org: TestOrg,
  as: keyof Clients,
  body: ReturnType<typeof newAbsence>,
) {
  const { state } = await expectJson(
    await api[as].post(org.path("/absences"), body),
  );
  const absence = findAbsence(state, body.id);
  expect(absence).toBeDefined();
  return absence as Absence;
}

async function review(
  api: Clients,
  org: TestOrg,
  id: string,
  status: Absence["status"],
  message?: string,
) {
  const { state } = await expectJson(
    await api.admin.post(org.path(`/absences/${id}/review`), {
      status,
      ...(message === undefined ? {} : { message }),
    }),
  );
  return findAbsence(state, id) as Absence;
}

async function messagesOf(
  api: Clients,
  org: TestOrg,
  as: keyof Clients,
  params?: Record<string, string>,
) {
  const { messages } = await expectJson<{ messages: AbsenceMessage[] }>(
    await api[as].get(org.path("/absences/messages"), params),
  );
  return messages;
}

test.describe("absences access", { tag: "@api" }, () => {
  let org: TestOrg;
  let absenceId: string;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Absences Access Org");
    absenceId = (
      await addAbsence(api, org, "member", newAbsence(org.ids.member))
    ).id;
  });

  test("every route needs a session", async ({ api }) => {
    const { anonymous } = api;
    const body = newAbsence(org.ids.member, { id: absenceId });
    for (const response of [
      await anonymous.post(org.path("/absences"), newAbsence(org.ids.member)),
      await anonymous.get(org.path("/absences/messages")),
      await anonymous.put(org.path(`/absences/${absenceId}`), body),
      await anonymous.delete(org.path(`/absences/${absenceId}`)),
      await anonymous.post(org.path(`/absences/${absenceId}/review`), {
        status: "approved",
      }),
      await anonymous.post(org.path(`/absences/${absenceId}/messages`), {
        body: "Hello",
      }),
    ])
      await expectError(response, 401, "Sign in to use the planner.");
  });

  test("non-members get 404 for every route", async ({ api }) => {
    const { outsider } = api;
    const body = newAbsence(org.ids.member, { id: absenceId });
    for (const response of [
      await outsider.post(org.path("/absences"), newAbsence(org.ids.member)),
      await outsider.get(org.path("/absences/messages")),
      await outsider.put(org.path(`/absences/${absenceId}`), body),
      await outsider.delete(org.path(`/absences/${absenceId}`)),
      await outsider.post(org.path(`/absences/${absenceId}/review`), {
        status: "approved",
      }),
      await outsider.post(org.path(`/absences/${absenceId}/messages`), {
        body: "Hello",
      }),
    ])
      await expectError(response, 404, "Organization not found.");
    // Nothing changed.
    expect(await storedAbsence(api, org, absenceId)).toMatchObject({
      status: "pending",
      startDate: "2031-03-03",
    });
  });
});

test.describe("POST /api/orgs/:org/absences", { tag: "@api" }, () => {
  let org: TestOrg;
  let otherOrg: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Absences Create Org");
    otherOrg = await createOrg(api, "Absences Other Org");
  });

  test("an administrator's absence is approved right away", async ({ api }) => {
    const body = newAbsence(org.ids.member, {
      type: "training",
      note: "Course",
    });
    const before = Date.now();
    const response = await api.admin.post(org.path("/absences"), body);
    const result = await expectJson(response);
    expect(result.conflict).toBe(false);
    expect(typeof result.state.revision).toBe("number");
    const absence = findAbsence(result.state, body.id);
    expect(absence).toEqual({
      ...body,
      status: "approved",
      reviewedBy: org.ids.admin,
      reviewedAt: expect.stringMatching(isoTimestamp),
    });
    expect(Date.parse(absence?.reviewedAt ?? "")).toBeGreaterThanOrEqual(
      before - 60_000,
    );
    expect(await storedAbsence(api, org, body.id)).toEqual(absence);
  });

  test("the owner's absence is approved and reviewed by the owner", async ({
    api,
  }) => {
    const absence = await addAbsence(
      api,
      org,
      "owner",
      newAbsence(org.ids.owner),
    );
    expect(absence).toMatchObject({
      status: "approved",
      reviewedBy: org.ids.owner,
      reviewedAt: expect.stringMatching(isoTimestamp),
    });
  });

  test("a team member's own absence is a pending request", async ({ api }) => {
    const body = newAbsence(org.ids.member, { type: "sick", note: "Flu" });
    const absence = await addAbsence(api, org, "member", body);
    expect(absence).toEqual({
      ...body,
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
    });
    expect(await storedAbsence(api, org, body.id)).toEqual(absence);
  });

  test("approval fields sent by the client are ignored", async ({ api }) => {
    const body = {
      ...newAbsence(org.ids.member),
      status: "approved",
      reviewedBy: org.ids.owner,
      reviewedAt: "2030-01-01T00:00:00.000Z",
    };
    const { state } = await expectJson(
      await api.member.post(org.path("/absences"), body),
    );
    expect(findAbsence(state, body.id)).toMatchObject({
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
    });
  });

  test("records a partial-day absence, also until midnight", async ({
    api,
  }) => {
    for (const [startTime, endTime] of [
      ["08:00", "12:30"],
      ["13:00", "24:00"],
    ]) {
      const body = newAbsence(org.ids.admin, { startTime, endTime });
      const absence = await addAbsence(api, org, "admin", body);
      expect(absence).toMatchObject({ startTime, endTime });
      expect(await storedAbsence(api, org, body.id)).toMatchObject({
        startTime,
        endTime,
      });
    }
  });

  test("accepts every absence reason and a 180-character note", async ({
    api,
  }) => {
    for (const type of [
      "vacation",
      "sick",
      "accident",
      "military",
      "training",
      "parental",
      "compensation",
      "other",
    ]) {
      const body = newAbsence(org.ids.member, { type, note: "n".repeat(180) });
      expect(await addAbsence(api, org, "member", body)).toMatchObject({
        type,
        note: body.note,
      });
    }
  });

  test("saves the note without surrounding spaces", async ({ api }) => {
    const body = newAbsence(org.ids.member, { note: "  back soon " });
    await expectJson(await api.member.post(org.path("/absences"), body));
    expect(await storedAbsence(api, org, body.id)).toMatchObject({
      note: "back soon",
    });
  });

  test("checks access before the body, and the body before lookups", async ({
    api,
  }) => {
    // Naming someone else is refused even when the body is malformed.
    await expectError(
      await api.member.post(org.path("/absences"), {
        ...newAbsence(org.ids.admin),
        type: "holiday",
      }),
      403,
      "Team members may only add their own absences.",
    );
    // An invalid absence is a 400 even when it doesn't exist.
    await expectError(
      await api.member.put(
        org.path(`/absences/${uid("missing")}`),
        newAbsence(org.ids.member, {
          startDate: "2031-03-09",
          endDate: "2031-03-08",
        }),
      ),
      400,
      "Absence dates are invalid or the end date is before the start date.",
    );
  });

  test("team members may only add their own absences", async ({ api }) => {
    for (const memberId of [org.ids.admin, org.ids.owner, uid("nobody")]) {
      const body = newAbsence(memberId);
      await expectError(
        await api.member.post(org.path("/absences"), body),
        403,
        "Team members may only add their own absences.",
      );
      expect(await storedAbsence(api, org, body.id)).toBeUndefined();
    }
  });

  test("rejects bodies that break the schema", async ({ api }) => {
    const valid = newAbsence(org.ids.member);
    const { id: _id, ...withoutId } = valid;
    const { note: _note, ...withoutNote } = valid;
    const { startTime: _startTime, ...withoutStartTime } = valid;
    for (const body of [
      {},
      withoutId,
      withoutNote,
      withoutStartTime,
      { ...valid, id: "" },
      { ...valid, id: "x".repeat(121) },
      { ...valid, memberId: 42 },
      { ...valid, memberId: "" },
      { ...valid, type: "holiday" },
      { ...valid, type: null },
      { ...valid, startDate: "2031-3-3" },
      { ...valid, endDate: "03.07.2031" },
      { ...valid, startDate: null },
      { ...valid, startTime: "8:00", endTime: "12:00" },
      { ...valid, startTime: "24:00", endTime: "24:00" },
      { ...valid, startTime: "08:00", endTime: "24:01" },
      { ...valid, startTime: "08:60", endTime: "12:00" },
      { ...valid, note: "n".repeat(181) },
      { ...valid, note: null },
    ]) {
      await expectError(await api.admin.post(org.path("/absences"), body), 422);
    }
    expect(await storedAbsence(api, org, valid.id)).toBeUndefined();
  });

  test("rejects an absence without a reason", async ({ api }) => {
    // Regression: `t.UnionEnum` filled a missing type with "vacation".
    const { type: _type, ...withoutType } = newAbsence(org.ids.member);
    await expectError(
      await api.admin.post(org.path("/absences"), withoutType),
      422,
    );
    expect(await storedAbsence(api, org, withoutType.id)).toBeUndefined();
  });

  test("rejects invalid absences with the validation message", async ({
    api,
  }) => {
    const cases: [ReturnType<typeof newAbsence>, string | RegExp][] = [
      [
        newAbsence(org.ids.member, {
          startDate: "2031-03-07",
          endDate: "2031-03-06",
        }),
        "Absence dates are invalid or the end date is before the start date.",
      ],
      [
        newAbsence(org.ids.member, {
          startDate: "2031-02-30",
          endDate: "2031-03-02",
        }),
        "Absence dates are invalid or the end date is before the start date.",
      ],
      [
        newAbsence(org.ids.member, { startTime: "08:00", endTime: null }),
        "A partial-day absence needs both a start and end time (HH:MM), or neither for all day.",
      ],
      [
        newAbsence(org.ids.member, { startTime: null, endTime: "12:00" }),
        "A partial-day absence needs both a start and end time (HH:MM), or neither for all day.",
      ],
      [
        newAbsence(org.ids.member, { startTime: "12:00", endTime: "12:00" }),
        "A partial-day absence must end after it starts.",
      ],
      [
        newAbsence(org.ids.member, { startTime: "14:00", endTime: "09:00" }),
        "A partial-day absence must end after it starts.",
      ],
      [
        newAbsence(uid("nobody")),
        "An absence references a person who is not in the team.",
      ],
      [
        newAbsence(org.ids.member, { id: ` ${uid("absence")}` }),
        "Absence IDs must be unique.",
      ],
    ];
    for (const [body, message] of cases) {
      await expectError(
        await api.admin.post(org.path("/absences"), body),
        400,
        message,
      );
      expect(await storedAbsence(api, org, body.id)).toBeUndefined();
    }
  });

  test("team members get the same validation errors", async ({ api }) => {
    await expectError(
      await api.member.post(
        org.path("/absences"),
        newAbsence(org.ids.member, {
          startDate: "2031-03-07",
          endDate: "2031-03-01",
        }),
      ),
      400,
      "Absence dates are invalid or the end date is before the start date.",
    );
  });

  test("rejects an ID that is already used in the organization", async ({
    api,
  }) => {
    const first = await addAbsence(
      api,
      org,
      "admin",
      newAbsence(org.ids.admin),
    );
    await expectError(
      await api.admin.post(
        org.path("/absences"),
        newAbsence(org.ids.member, {
          id: first.id,
          startDate: "2031-04-01",
          endDate: "2031-04-01",
        }),
      ),
      400,
      "Absence IDs must be unique.",
    );
    expect(await storedAbsence(api, org, first.id)).toEqual(first);
  });

  test("rejects an ID that belongs to another organization", async ({
    api,
  }) => {
    const foreign = await addAbsence(
      api,
      otherOrg,
      "admin",
      newAbsence(otherOrg.ids.admin),
    );
    await expectError(
      await api.admin.post(
        org.path("/absences"),
        newAbsence(org.ids.admin, { id: foreign.id }),
      ),
      400,
      `The ID “${foreign.id}” is already in use.`,
    );
    expect(await storedAbsence(api, otherOrg, foreign.id)).toEqual(foreign);
    expect(await storedAbsence(api, org, foreign.id)).toBeUndefined();
  });
});

test.describe("absence notes", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Absence Notes Org");
  });

  test("are blanked for other team members but not for administrators", async ({
    api,
  }) => {
    const others = newAbsence(org.ids.admin, { note: "Doctor's appointment" });
    await addAbsence(api, org, "admin", others);
    const own = newAbsence(org.ids.member, { note: "My own note" });

    // The member's own change answers with others' notes blanked.
    const { state: afterOwn } = await expectJson(
      await api.member.post(org.path("/absences"), own),
    );
    expect(findAbsence(afterOwn, others.id)?.note).toBe("");
    expect(findAbsence(afterOwn, own.id)?.note).toBe("My own note");

    const { state: memberView } = await expectJson(
      await api.member.get(org.path("/state")),
    );
    expect(findAbsence(memberView, others.id)).toMatchObject({
      note: "",
      status: "approved",
      startDate: others.startDate,
    });
    expect(findAbsence(memberView, own.id)?.note).toBe("My own note");

    for (const account of ["admin", "owner"] as const) {
      const { state } = await expectJson(
        await api[account].get(org.path("/state")),
      );
      expect(findAbsence(state, others.id)?.note).toBe("Doctor's appointment");
      expect(findAbsence(state, own.id)?.note).toBe("My own note");
    }

    // Administrators get every note in change results too.
    const { state: adminResult } = await expectJson(
      await api.admin.post(org.path("/absences"), newAbsence(org.ids.admin)),
    );
    expect(findAbsence(adminResult, own.id)?.note).toBe("My own note");
  });
});

test.describe("GET /api/orgs/:org/absences/messages", { tag: "@api" }, () => {
  let org: TestOrg;
  let memberAbsence: string;
  let adminAbsence: string;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Absence Messages List Org");
    memberAbsence = (
      await addAbsence(api, org, "member", newAbsence(org.ids.member))
    ).id;
    adminAbsence = (
      await addAbsence(api, org, "admin", newAbsence(org.ids.admin))
    ).id;
    for (const [account, id, body] of [
      ["member", memberAbsence, "First from member"],
      ["admin", memberAbsence, "Reply from admin"],
      ["admin", adminAbsence, "Admin's own thread"],
    ] as const)
      await expectJson(
        await api[account].post(org.path(`/absences/${id}/messages`), {
          body,
        }),
      );
  });

  test("starts empty in a new organization", async ({ api }) => {
    const fresh = await createOrg(api, "Absence Messages Empty Org");
    expect(await messagesOf(api, fresh, "admin")).toEqual([]);
    expect(await messagesOf(api, fresh, "member")).toEqual([]);
  });

  test("administrators see every thread, oldest first", async ({ api }) => {
    for (const account of ["admin", "owner"] as const) {
      const messages = await messagesOf(api, org, account);
      expect(messages.map(({ body }) => body)).toEqual([
        "First from member",
        "Reply from admin",
        "Admin's own thread",
      ]);
      expect(messages[0]).toEqual({
        id: expect.stringMatching(/^message-/),
        absenceId: memberAbsence,
        authorMemberId: org.ids.member,
        authorName: "member@example.com",
        body: "First from member",
        createdAt: expect.stringMatching(isoTimestamp),
      });
      expect(messages[1]).toMatchObject({
        absenceId: memberAbsence,
        authorMemberId: org.ids.admin,
        authorName: "manager@example.com",
      });
    }
  });

  test("administrators can filter by member", async ({ api }) => {
    const forMember = await messagesOf(api, org, "admin", {
      memberId: org.ids.member,
    });
    expect(forMember.map(({ body }) => body)).toEqual([
      "First from member",
      "Reply from admin",
    ]);
    const forAdmin = await messagesOf(api, org, "owner", {
      memberId: org.ids.admin,
    });
    expect(forAdmin.map(({ body }) => body)).toEqual(["Admin's own thread"]);
    expect(
      await messagesOf(api, org, "admin", { memberId: org.ids.owner }),
    ).toEqual([]);
    expect(
      await messagesOf(api, org, "admin", { memberId: uid("nobody") }),
    ).toEqual([]);
  });

  test("team members only see threads on their own absences", async ({
    api,
  }) => {
    const own = await messagesOf(api, org, "member");
    expect(own.map(({ body }) => body)).toEqual([
      "First from member",
      "Reply from admin",
    ]);
    expect(own.every(({ absenceId }) => absenceId === memberAbsence)).toBe(
      true,
    );
    expect(
      await messagesOf(api, org, "member", { memberId: org.ids.member }),
    ).toEqual(own);
  });

  test("team members may not ask for someone else's threads", async ({
    api,
  }) => {
    for (const memberId of [org.ids.admin, org.ids.owner, uid("nobody")])
      await expectError(
        await api.member.get(org.path("/absences/messages"), { memberId }),
        403,
        "Team members may only see their own absence messages.",
      );
  });

  test("does not include other organizations' messages", async ({ api }) => {
    const other = await createOrg(api, "Absence Messages Other Org");
    const absence = await addAbsence(
      api,
      other,
      "member",
      newAbsence(other.ids.member),
    );
    await expectJson(
      await api.member.post(other.path(`/absences/${absence.id}/messages`), {
        body: "Elsewhere",
      }),
    );
    expect(
      (await messagesOf(api, org, "admin")).map(({ body }) => body),
    ).not.toContain("Elsewhere");
    expect(
      (await messagesOf(api, other, "admin")).map(({ body }) => body),
    ).toEqual(["Elsewhere"]);
  });

  test("rejects an invalid member ID", async ({ api }) => {
    for (const memberId of ["", "x".repeat(121)])
      await expectError(
        await api.admin.get(org.path("/absences/messages"), { memberId }),
        422,
      );
  });
});

test.describe("PUT /api/orgs/:org/absences/:absenceId", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Absences Update Org");
  });

  async function update(
    api: Clients,
    as: keyof Clients,
    id: string,
    body: ReturnType<typeof newAbsence>,
  ) {
    const { state } = await expectJson(
      await api[as].put(org.path(`/absences/${id}`), body),
    );
    return findAbsence(state, id) as Absence;
  }

  test("a team member edits their own pending request", async ({ api }) => {
    const created = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    const changed = {
      ...newAbsence(org.ids.member, { id: created.id }),
      startDate: "2031-05-04",
      endDate: "2031-05-05",
      type: "other",
      note: "Moved",
    };
    const result = await expectJson(
      await api.member.put(org.path(`/absences/${created.id}`), changed),
    );
    expect(result.conflict).toBe(false);
    const absence = findAbsence(result.state, created.id);
    expect(absence).toEqual({
      ...changed,
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
    });
    expect(await storedAbsence(api, org, created.id)).toEqual(absence);
  });

  test("keeps the ID from the URL", async ({ api }) => {
    const created = await addAbsence(
      api,
      org,
      "admin",
      newAbsence(org.ids.admin),
    );
    const otherId = uid("absence");
    const { state } = await expectJson(
      await api.admin.put(
        org.path(`/absences/${created.id}`),
        newAbsence(org.ids.admin, { id: otherId, note: "Renamed?" }),
      ),
    );
    expect(findAbsence(state, created.id)?.note).toBe("Renamed?");
    expect(findAbsence(state, otherId)).toBeUndefined();
  });

  for (const [label, change] of [
    ["dates", { startDate: "2031-06-01", endDate: "2031-06-02" }],
    ["hours", { startTime: "09:00", endTime: "11:00" }],
    ["reason", { type: "sick" }],
  ] as const)
    for (const decision of ["approved", "rejected"] as const)
      test(`a team member changing the ${label} of an ${decision} request sends it back to pending`, async ({
        api,
      }) => {
        const created = await addAbsence(
          api,
          org,
          "member",
          newAbsence(org.ids.member),
        );
        await review(api, org, created.id, decision);
        const absence = await update(api, "member", created.id, {
          ...newAbsence(org.ids.member, { id: created.id }),
          ...change,
        });
        expect(absence).toMatchObject({
          ...change,
          status: "pending",
          reviewedBy: null,
          reviewedAt: null,
        });
        expect(await storedAbsence(api, org, created.id)).toEqual(absence);
      });

  for (const decision of ["approved", "rejected"] as const)
    test(`a team member editing only the note of an ${decision} request keeps the decision`, async ({
      api,
    }) => {
      const created = await addAbsence(
        api,
        org,
        "member",
        newAbsence(org.ids.member),
      );
      const reviewed = await review(api, org, created.id, decision);
      const absence = await update(api, "member", created.id, {
        ...newAbsence(org.ids.member, { id: created.id }),
        note: "Only the note changed",
      });
      expect(absence).toEqual({
        ...reviewed,
        note: "Only the note changed",
      });
      expect(await storedAbsence(api, org, created.id)).toEqual(absence);
    });

  test("administrators keep the status when editing", async ({ api }) => {
    const pending = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    expect(
      await update(api, "admin", pending.id, {
        ...newAbsence(org.ids.member, { id: pending.id }),
        startDate: "2031-07-01",
        endDate: "2031-07-03",
      }),
    ).toMatchObject({
      startDate: "2031-07-01",
      status: "pending",
      reviewedBy: null,
    });

    const approved = await addAbsence(
      api,
      org,
      "admin",
      newAbsence(org.ids.member),
    );
    expect(
      await update(api, "owner", approved.id, {
        ...newAbsence(org.ids.member, { id: approved.id }),
        type: "accident",
      }),
    ).toEqual({ ...approved, type: "accident" });

    const rejected = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    const decided = await review(api, org, rejected.id, "rejected");
    expect(
      await update(api, "admin", rejected.id, {
        ...newAbsence(org.ids.member, { id: rejected.id }),
        endDate: "2031-03-10",
      }),
    ).toEqual({ ...decided, endDate: "2031-03-10" });
  });

  test("administrators may move an absence to another person", async ({
    api,
  }) => {
    const created = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    expect(
      await update(api, "admin", created.id, {
        ...newAbsence(org.ids.admin, { id: created.id }),
      }),
    ).toMatchObject({ memberId: org.ids.admin });
    expect(await storedAbsence(api, org, created.id)).toMatchObject({
      memberId: org.ids.admin,
    });
  });

  test("an unknown absence is 404", async ({ api }) => {
    const id = uid("missing");
    for (const account of ["admin", "member"] as const)
      await expectError(
        await api[account].put(
          org.path(`/absences/${id}`),
          newAbsence(org.ids.member, { id }),
        ),
        404,
        "Absence not found.",
      );
    expect(await storedAbsence(api, org, id)).toBeUndefined();
  });

  test("team members may not edit someone else's absence", async ({ api }) => {
    const others = await addAbsence(
      api,
      org,
      "admin",
      newAbsence(org.ids.admin),
    );
    for (const memberId of [org.ids.admin, org.ids.member])
      await expectError(
        await api.member.put(
          org.path(`/absences/${others.id}`),
          newAbsence(memberId, { id: others.id, note: "Hijacked" }),
        ),
        403,
        "Team members may only edit their own absences.",
      );
    expect(await storedAbsence(api, org, others.id)).toEqual(others);
  });

  test("team members may not move their absence to someone else", async ({
    api,
  }) => {
    const own = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    for (const memberId of [org.ids.admin, uid("nobody")])
      await expectError(
        await api.member.put(
          org.path(`/absences/${own.id}`),
          newAbsence(memberId, { id: own.id }),
        ),
        403,
        "Team members may only edit their own absences.",
      );
    expect(await storedAbsence(api, org, own.id)).toEqual(own);
  });

  test("rejects bodies that break the schema", async ({ api }) => {
    const own = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    for (const body of [
      {},
      { ...own, type: "holiday" },
      { ...own, startDate: "tomorrow" },
      { ...own, note: "n".repeat(181) },
      { ...own, startTime: "25:00", endTime: "26:00" },
    ])
      await expectError(
        await api.member.put(org.path(`/absences/${own.id}`), body),
        422,
      );
    expect(await storedAbsence(api, org, own.id)).toEqual(own);
  });

  test("rejects invalid absences with the validation message", async ({
    api,
  }) => {
    const own = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    const base = newAbsence(org.ids.member, { id: own.id });
    for (const [body, message] of [
      [
        { ...base, startDate: "2031-03-09", endDate: "2031-03-08" },
        "Absence dates are invalid or the end date is before the start date.",
      ],
      [
        { ...base, startTime: "10:00", endTime: "09:00" },
        "A partial-day absence must end after it starts.",
      ],
    ] as const)
      await expectError(
        await api.member.put(org.path(`/absences/${own.id}`), body),
        400,
        message,
      );
    await expectError(
      await api.admin.put(
        org.path(`/absences/${own.id}`),
        newAbsence(uid("nobody"), { id: own.id }),
      ),
      400,
      "An absence references a person who is not in the team.",
    );
    expect(await storedAbsence(api, org, own.id)).toEqual(own);
  });
});

test.describe("DELETE /api/orgs/:org/absences/:absenceId", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Absences Delete Org");
  });

  test("a team member removes their own absence", async ({ api }) => {
    const own = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    const result = await expectJson(
      await api.member.delete(org.path(`/absences/${own.id}`)),
    );
    expect(result.conflict).toBe(false);
    expect(findAbsence(result.state, own.id)).toBeUndefined();
    expect(await storedAbsence(api, org, own.id)).toBeUndefined();
  });

  test("a team member removes their own approved absence", async ({ api }) => {
    const own = await addAbsence(api, org, "admin", newAbsence(org.ids.member));
    await expectJson(await api.member.delete(org.path(`/absences/${own.id}`)));
    expect(await storedAbsence(api, org, own.id)).toBeUndefined();
  });

  test("administrators remove anyone's absence", async ({ api }) => {
    for (const account of ["admin", "owner"] as const) {
      const others = await addAbsence(
        api,
        org,
        "member",
        newAbsence(org.ids.member),
      );
      const { state } = await expectJson(
        await api[account].delete(org.path(`/absences/${others.id}`)),
      );
      expect(findAbsence(state, others.id)).toBeUndefined();
      expect(await storedAbsence(api, org, others.id)).toBeUndefined();
    }
  });

  test("removing an absence keeps the others", async ({ api }) => {
    const keep = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    const drop = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    await expectJson(await api.member.delete(org.path(`/absences/${drop.id}`)));
    expect(await storedAbsence(api, org, keep.id)).toEqual(keep);
  });

  test("an unknown or already removed absence is 404", async ({ api }) => {
    const own = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    await expectJson(await api.member.delete(org.path(`/absences/${own.id}`)));
    for (const id of [own.id, uid("missing")])
      for (const account of ["admin", "member"] as const)
        await expectError(
          await api[account].delete(org.path(`/absences/${id}`)),
          404,
          "Absence not found.",
        );
  });

  test("team members may not remove someone else's absence", async ({
    api,
  }) => {
    const others = await addAbsence(
      api,
      org,
      "admin",
      newAbsence(org.ids.admin),
    );
    await expectError(
      await api.member.delete(org.path(`/absences/${others.id}`)),
      403,
      "Team members may only remove their own absences.",
    );
    expect(await storedAbsence(api, org, others.id)).toEqual(others);
  });
});

test.describe("POST /api/orgs/:org/absences/:absenceId/review", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Absences Review Org");
  });

  test("approves a pending request", async ({ api }) => {
    const pending = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    const result = await expectJson(
      await api.admin.post(org.path(`/absences/${pending.id}/review`), {
        status: "approved",
      }),
    );
    expect(result.conflict).toBe(false);
    const absence = findAbsence(result.state, pending.id);
    expect(absence).toEqual({
      ...pending,
      status: "approved",
      reviewedBy: org.ids.admin,
      reviewedAt: expect.stringMatching(isoTimestamp),
    });
    expect(await storedAbsence(api, org, pending.id)).toEqual(absence);
    // No message was asked for.
    expect(
      (await messagesOf(api, org, "admin")).filter(
        ({ absenceId }) => absenceId === pending.id,
      ),
    ).toEqual([]);
  });

  test("rejects a request; the owner is recorded as reviewer", async ({
    api,
  }) => {
    const pending = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    const { state } = await expectJson(
      await api.owner.post(org.path(`/absences/${pending.id}/review`), {
        status: "rejected",
      }),
    );
    expect(findAbsence(state, pending.id)).toMatchObject({
      status: "rejected",
      reviewedBy: org.ids.owner,
      reviewedAt: expect.stringMatching(isoTimestamp),
    });
    expect(await storedAbsence(api, org, pending.id)).toMatchObject({
      status: "rejected",
      reviewedBy: org.ids.owner,
    });
  });

  test("changes a decision and reopens it", async ({ api }) => {
    const pending = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    expect(await review(api, org, pending.id, "approved")).toMatchObject({
      status: "approved",
      reviewedBy: org.ids.admin,
    });
    expect(await review(api, org, pending.id, "rejected")).toMatchObject({
      status: "rejected",
      reviewedBy: org.ids.admin,
      reviewedAt: expect.stringMatching(isoTimestamp),
    });
    const reopened = await review(api, org, pending.id, "pending");
    expect(reopened).toEqual({
      ...pending,
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
    });
    expect(await storedAbsence(api, org, pending.id)).toEqual(reopened);
  });

  test("reopens an administrator's own approved absence", async ({ api }) => {
    const approved = await addAbsence(
      api,
      org,
      "admin",
      newAbsence(org.ids.admin),
    );
    expect(await review(api, org, approved.id, "pending")).toMatchObject({
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
    });
  });

  test("the same status changes nothing", async ({ api }) => {
    const approved = await addAbsence(
      api,
      org,
      "owner",
      newAbsence(org.ids.member),
    );
    const again = await review(api, org, approved.id, "approved");
    // Still reviewed by the owner at the original time, not by the admin now.
    expect(again).toEqual(approved);
    expect(await storedAbsence(api, org, approved.id)).toEqual(approved);

    const pending = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    expect(await review(api, org, pending.id, "pending")).toEqual(pending);
  });

  test("posts the review message, trimmed, to the absence's thread", async ({
    api,
  }) => {
    const pending = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    await review(api, org, pending.id, "rejected", "  Too busy that week.  ");
    const thread = (await messagesOf(api, org, "member")).filter(
      ({ absenceId }) => absenceId === pending.id,
    );
    expect(thread).toEqual([
      {
        id: expect.stringMatching(/^message-/),
        absenceId: pending.id,
        authorMemberId: org.ids.admin,
        authorName: "manager@example.com",
        body: "Too busy that week.",
        createdAt: expect.stringMatching(isoTimestamp),
      },
    ]);
  });

  test("posts the message even when the status is unchanged", async ({
    api,
  }) => {
    const pending = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    await review(api, org, pending.id, "pending", "Still thinking.");
    expect(
      (await messagesOf(api, org, "admin"))
        .filter(({ absenceId }) => absenceId === pending.id)
        .map(({ body }) => body),
    ).toEqual(["Still thinking."]);
  });

  test("a blank message posts nothing", async ({ api }) => {
    const pending = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    for (const message of ["", "   "])
      await review(api, org, pending.id, "approved", message);
    expect(
      (await messagesOf(api, org, "admin")).filter(
        ({ absenceId }) => absenceId === pending.id,
      ),
    ).toEqual([]);
  });

  test("only administrators may review", async ({ api }) => {
    const own = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    for (const status of ["approved", "rejected", "pending"])
      await expectError(
        await api.member.post(org.path(`/absences/${own.id}/review`), {
          status,
          message: "Approving myself",
        }),
        403,
        "Only organization administrators may approve or reject absences.",
      );
    expect(await storedAbsence(api, org, own.id)).toEqual(own);
    expect(
      (await messagesOf(api, org, "member")).filter(
        ({ absenceId }) => absenceId === own.id,
      ),
    ).toEqual([]);
  });

  test("an unknown absence is 404 and posts no message", async ({ api }) => {
    const id = uid("missing");
    await expectError(
      await api.admin.post(org.path(`/absences/${id}/review`), {
        status: "approved",
        message: "Lost",
      }),
      404,
      "Absence not found.",
    );
    expect(
      (await messagesOf(api, org, "admin")).filter(
        ({ absenceId }) => absenceId === id,
      ),
    ).toEqual([]);
  });

  test("rejects bodies that break the schema", async ({ api }) => {
    const pending = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    for (const body of [
      { status: "maybe" },
      { status: null },
      { status: "approved", message: 42 },
      { status: "approved", message: "m".repeat(1001) },
    ])
      await expectError(
        await api.admin.post(org.path(`/absences/${pending.id}/review`), body),
        422,
      );
    expect(await storedAbsence(api, org, pending.id)).toEqual(pending);
  });

  test("rejects a review without a status", async ({ api }) => {
    // Regression: `t.UnionEnum` filled a missing status with "pending", which
    // silently reopened decided absences.
    const approved = await addAbsence(
      api,
      org,
      "admin",
      newAbsence(org.ids.member),
    );
    for (const body of [{}, { message: "Just a note" }])
      await expectError(
        await api.admin.post(org.path(`/absences/${approved.id}/review`), body),
        422,
      );
    expect(await storedAbsence(api, org, approved.id)).toEqual(approved);
  });
});

test.describe("POST /api/orgs/:org/absences/:absenceId/messages", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Absence Messages Post Org");
  });

  test("a team member writes on their own absence", async ({ api }) => {
    const own = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    const before = Date.now();
    const { message } = await expectJson<{ message: AbsenceMessage }>(
      await api.member.post(org.path(`/absences/${own.id}/messages`), {
        body: "  Can I take this week?\nThanks  ",
      }),
    );
    expect(message).toEqual({
      id: expect.stringMatching(/^message-[0-9a-f-]{36}$/),
      absenceId: own.id,
      authorMemberId: org.ids.member,
      authorName: "member@example.com",
      body: "Can I take this week?\nThanks",
      createdAt: expect.stringMatching(isoTimestamp),
    });
    expect(Date.parse(message.createdAt)).toBeGreaterThanOrEqual(
      before - 60_000,
    );
    expect(await messagesOf(api, org, "member")).toContainEqual(message);
    expect(await messagesOf(api, org, "admin")).toContainEqual(message);
  });

  test("administrators write on anyone's absence", async ({ api }) => {
    const others = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    for (const [account, authorMemberId, authorName] of [
      ["admin", org.ids.admin, "manager@example.com"],
      ["owner", org.ids.owner, undefined],
    ] as const) {
      const { message } = await expectJson<{ message: AbsenceMessage }>(
        await api[account].post(org.path(`/absences/${others.id}/messages`), {
          body: `From ${account}`,
        }),
      );
      expect(message).toMatchObject({
        absenceId: others.id,
        authorMemberId,
        body: `From ${account}`,
      });
      if (authorName) expect(message.authorName).toBe(authorName);
      else expect(message.authorName.length).toBeGreaterThan(0);
      // The owner of the absence sees the reply.
      expect(await messagesOf(api, org, "member")).toContainEqual(message);
    }
  });

  test("accepts a 1000-character message", async ({ api }) => {
    const own = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    const body = "m".repeat(1000);
    const { message } = await expectJson(
      await api.member.post(org.path(`/absences/${own.id}/messages`), {
        body,
      }),
    );
    expect(message.body).toBe(body);
  });

  test("rejects a message that is blank after trimming", async ({ api }) => {
    const own = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    for (const body of [" ", "  \n\t "])
      await expectError(
        await api.member.post(org.path(`/absences/${own.id}/messages`), {
          body,
        }),
        400,
        "Write a message of up to 1000 characters.",
      );
    expect(
      (await messagesOf(api, org, "member")).filter(
        ({ absenceId }) => absenceId === own.id,
      ),
    ).toEqual([]);
  });

  test("rejects bodies that break the schema", async ({ api }) => {
    const own = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member),
    );
    for (const body of [
      {},
      { body: "" },
      { body: null },
      { body: 42 },
      { body: "m".repeat(1001) },
    ])
      await expectError(
        await api.member.post(org.path(`/absences/${own.id}/messages`), body),
        422,
      );
  });

  test("an unknown absence is 404", async ({ api }) => {
    for (const account of ["admin", "member"] as const)
      await expectError(
        await api[account].post(
          org.path(`/absences/${uid("missing")}/messages`),
          { body: "Hello?" },
        ),
        404,
        "Absence not found.",
      );
  });

  test("another organization's absence is 404", async ({ api }) => {
    const other = await createOrg(api, "Absence Messages Foreign Org");
    const foreign = await addAbsence(
      api,
      other,
      "admin",
      newAbsence(other.ids.admin),
    );
    await expectError(
      await api.admin.post(org.path(`/absences/${foreign.id}/messages`), {
        body: "Crossing over",
      }),
      404,
      "Absence not found.",
    );
    expect(await messagesOf(api, other, "admin")).toEqual([]);
  });

  test("team members may not write on someone else's absence", async ({
    api,
  }) => {
    const others = await addAbsence(
      api,
      org,
      "admin",
      newAbsence(org.ids.admin),
    );
    await expectError(
      await api.member.post(org.path(`/absences/${others.id}/messages`), {
        body: "Nosy",
      }),
      404,
      "Absence not found.",
    );
    expect(
      (await messagesOf(api, org, "admin")).filter(
        ({ absenceId }) => absenceId === others.id,
      ),
    ).toEqual([]);
  });
});
