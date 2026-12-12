import {
  type Client,
  type Clients,
  createOrg,
  expect,
  expectError,
  expectJson,
  type TestOrg,
  test,
  uid,
} from "./fixtures";

type Notification = {
  key: string;
  kind: "absence" | "expense";
  id: string;
  event: "requested" | "approved" | "rejected" | "reimbursed";
  memberId: string;
  memberName: string;
  reviewerName: string | null;
  at: string;
  absence?: Record<string, unknown>;
  expense?: Record<string, unknown>;
};

type Feed = { items: Notification[]; seenAt: string | null };

const isoTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

async function feedOf(client: Client, org: TestOrg): Promise<Feed> {
  return expectJson<Feed>(await client.get(org.path("/notifications")));
}

/** The feed's items about one request. */
async function itemsFor(client: Client, org: TestOrg, id: string) {
  return (await feedOf(client, org)).items.filter((item) => item.id === id);
}

function absenceBody(
  memberId: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: uid("absence"),
    memberId,
    type: "vacation",
    startDate: "2031-03-03",
    endDate: "2031-03-07",
    startTime: null,
    endTime: null,
    note: "",
    ...overrides,
  };
}

async function requestAbsence(
  client: Client,
  org: TestOrg,
  memberId: string,
  overrides: Record<string, unknown> = {},
) {
  const body = absenceBody(memberId, overrides);
  await expectJson(await client.post(org.path("/absences"), body));
  return body;
}

async function submitExpense(
  client: Client,
  org: TestOrg,
  overrides: Record<string, string> = {},
): Promise<{ id: string; status: string }> {
  const { expense } = await expectJson(
    await client.fetch(org.path("/expenses"), {
      method: "POST",
      multipart: {
        date: "2026-03-14",
        amount: "12.50",
        currency: "CHF",
        comment: "Train ticket",
        ...overrides,
      },
    }),
  );
  return expense;
}

async function changeExpense(
  client: Client,
  org: TestOrg,
  id: string,
  amount: string,
) {
  const { expense } = await expectJson(
    await client.fetch(org.path(`/expenses/${id}`), {
      method: "PUT",
      multipart: {
        date: "2026-03-14",
        amount,
        currency: "CHF",
        comment: "Train ticket",
      },
    }),
  );
  return expense;
}

async function reviewExpense(
  api: Clients,
  org: TestOrg,
  id: string,
  status: string,
  note = "",
) {
  await expectJson(
    await api.admin.post(org.path(`/expenses/${id}/review`), { status, note }),
  );
}

async function reviewAbsence(
  api: Clients,
  org: TestOrg,
  id: string,
  status: string,
) {
  await expectJson(
    await api.admin.post(org.path(`/absences/${id}/review`), { status }),
  );
}

test.describe("notifications access", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Notifications Access Org");
  });

  test("both routes need a session", async ({ api }) => {
    await expectError(
      await api.anonymous.get(org.path("/notifications")),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.anonymous.post(org.path("/notifications/seen")),
      401,
      "Sign in to use the planner.",
    );
  });

  test("non-members get 404", async ({ api }) => {
    await expectError(
      await api.outsider.get(org.path("/notifications")),
      404,
      "Organization not found.",
    );
    await expectError(
      await api.outsider.post(org.path("/notifications/seen")),
      404,
      "Organization not found.",
    );
  });

  test("marking read from another site is refused", async ({ api }) => {
    await expectError(
      await api.member.post(org.path("/notifications/seen"), undefined, {
        headers: { origin: "https://evil.example" },
      }),
      403,
      "Cross-origin changes are not allowed.",
    );
    expect((await feedOf(api.member, org)).seenAt).toBeNull();
  });
});

test.describe("GET /api/orgs/:org/notifications", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeEach(async ({ api }) => {
    org = await createOrg(api, "Notifications Feed Org");
  });

  test("a new organization has nothing to tell anyone", async ({ api }) => {
    for (const client of [api.owner, api.admin, api.member])
      expect(await feedOf(client, org)).toEqual({ items: [], seenAt: null });
  });

  test("administrators see requests waiting for them, newest first", async ({
    api,
  }) => {
    const absence = await requestAbsence(api.member, org, org.ids.member, {
      startTime: "08:00",
      endTime: "12:00",
      note: "Dentist",
    });
    const expense = await submitExpense(api.member, org);
    for (const client of [api.owner, api.admin]) {
      const { items } = await feedOf(client, org);
      expect(items).toHaveLength(2);
      const [first, second] = items;
      expect(first).toMatchObject({
        kind: "expense",
        id: expense.id,
        event: "requested",
        memberId: org.ids.member,
        memberName: "member@example.com",
        reviewerName: null,
        expense: {
          date: "2026-03-14",
          amountCents: 1250,
          currency: "CHF",
          comment: "Train ticket",
          reviewNote: "",
        },
      });
      expect(second).toMatchObject({
        kind: "absence",
        id: absence.id,
        event: "requested",
        absence: {
          type: "vacation",
          startDate: "2031-03-03",
          endDate: "2031-03-07",
          startTime: "08:00",
          endTime: "12:00",
          note: "Dentist",
        },
      });
      expect(first?.at).toMatch(isoTimestamp);
      expect(first && second && first.at >= second.at).toBe(true);
      expect(first?.key).not.toBe(second?.key);
    }
  });

  test("team members never see other people's requests", async ({ api }) => {
    await submitExpense(api.admin, org);
    await requestAbsence(api.member, org, org.ids.member);
    expect((await feedOf(api.member, org)).items).toEqual([]);
  });

  test("people aren't asked to approve their own requests", async ({ api }) => {
    const own = await submitExpense(api.admin, org);
    expect(await itemsFor(api.admin, org, own.id)).toEqual([]);
    // The other administrators still see it.
    expect(await itemsFor(api.owner, org, own.id)).toMatchObject([
      { event: "requested", memberId: org.ids.admin },
    ]);
  });

  test("decided requests leave the approvers' feed and reach the requester", async ({
    api,
  }) => {
    const absence = await requestAbsence(api.member, org, org.ids.member);
    const expense = await submitExpense(api.member, org);
    await reviewAbsence(api, org, absence.id, "approved");
    await reviewExpense(api, org, expense.id, "rejected", "Missing receipt");

    expect((await feedOf(api.owner, org)).items).toEqual([]);
    const { items } = await feedOf(api.member, org);
    expect(items).toHaveLength(2);
    expect(items).toContainEqual(
      expect.objectContaining({
        kind: "absence",
        id: absence.id,
        event: "approved",
        reviewerName: "manager@example.com",
      }),
    );
    expect(items).toContainEqual(
      expect.objectContaining({
        kind: "expense",
        id: expense.id,
        event: "rejected",
        reviewerName: "manager@example.com",
        expense: expect.objectContaining({ reviewNote: "Missing receipt" }),
      }),
    );
    // The administrator who decided isn't told about their own decision.
    expect((await feedOf(api.admin, org)).items).toEqual([]);
  });

  test("each decision on an expense is a new notification", async ({ api }) => {
    const expense = await submitExpense(api.member, org);
    await reviewExpense(api, org, expense.id, "approved");
    const [approved] = await itemsFor(api.member, org, expense.id);
    expect(approved?.event).toBe("approved");
    await reviewExpense(api, org, expense.id, "reimbursed");
    const [reimbursed] = await itemsFor(api.member, org, expense.id);
    expect(reimbursed?.event).toBe("reimbursed");
    expect(reimbursed?.key).not.toBe(approved?.key);
    expect(reimbursed && approved && reimbursed.at >= approved.at).toBe(true);
  });

  test("reopening a decision takes it back from the requester", async ({
    api,
  }) => {
    const expense = await submitExpense(api.member, org);
    await reviewExpense(api, org, expense.id, "approved");
    await reviewExpense(api, org, expense.id, "pending");
    expect(await itemsFor(api.member, org, expense.id)).toEqual([]);
    expect(await itemsFor(api.owner, org, expense.id)).toMatchObject([
      { event: "requested" },
    ]);
  });

  test("an absence an administrator records for someone tells them", async ({
    api,
  }) => {
    const absence = await requestAbsence(api.admin, org, org.ids.member);
    expect(await itemsFor(api.member, org, absence.id)).toMatchObject([
      { event: "approved", reviewerName: "manager@example.com" },
    ]);
    // An administrator's own entry needs no telling.
    const own = await requestAbsence(api.admin, org, org.ids.admin);
    expect(await itemsFor(api.admin, org, own.id)).toEqual([]);
  });

  test("a changed request is announced again; a new note isn't", async ({
    api,
  }) => {
    const absence = await requestAbsence(api.member, org, org.ids.member);
    const [requested] = await itemsFor(api.owner, org, absence.id);
    expect(requested?.event).toBe("requested");

    await expectJson(
      await api.member.put(org.path(`/absences/${absence.id}`), {
        ...absence,
        note: "Family visit",
      }),
    );
    const [noted] = await itemsFor(api.owner, org, absence.id);
    expect(noted?.at).toBe(requested?.at);
    expect(noted?.absence?.note).toBe("Family visit");

    await reviewAbsence(api, org, absence.id, "approved");
    await expectJson(
      await api.member.put(org.path(`/absences/${absence.id}`), {
        ...absence,
        endDate: "2031-03-10",
      }),
    );
    const [changed] = await itemsFor(api.owner, org, absence.id);
    expect(changed?.event).toBe("requested");
    expect(changed && requested && changed.at > requested.at).toBe(true);
    // The approval no longer stands, so the requester's notice is gone.
    expect(await itemsFor(api.member, org, absence.id)).toEqual([]);
  });

  test("an edited approved or rejected expense is announced again", async ({
    api,
  }) => {
    for (const decision of ["approved", "rejected"]) {
      const expense = await submitExpense(api.member, org);
      const [requested] = await itemsFor(api.owner, org, expense.id);
      await reviewExpense(
        api,
        org,
        expense.id,
        decision,
        decision === "rejected" ? "Too much" : "",
      );
      expect(await itemsFor(api.owner, org, expense.id)).toEqual([]);
      const updated = await changeExpense(api.member, org, expense.id, "9.90");
      expect(updated.status).toBe("pending");
      const [again] = await itemsFor(api.owner, org, expense.id);
      expect(again).toMatchObject({
        event: "requested",
        expense: { amountCents: 990 },
      });
      expect(again && requested && again.at > requested.at).toBe(true);
    }
  });

  test("only features people have are included", async ({ api }) => {
    const absence = await requestAbsence(api.member, org, org.ids.member);
    const expense = await submitExpense(api.member, org);
    await reviewAbsence(api, org, absence.id, "approved");
    await reviewExpense(api, org, expense.id, "approved");
    await expectJson(
      await api.owner.put(org.path(`/members/${org.ids.member}/features`), {
        enabled: [],
        disabled: ["expenses"],
      }),
    );
    expect(
      (await feedOf(api.member, org)).items.map((item) => item.kind),
    ).toEqual(["absence"]);

    const pending = await requestAbsence(api.member, org, org.ids.member, {
      startDate: "2031-04-01",
      endDate: "2031-04-01",
    });
    await expectJson(
      await api.owner.put(org.path("/features"), {
        features: ["planning", "teams", "time", "projects", "expenses"],
      }),
    );
    // Without absences anywhere, administrators get no absence requests.
    expect(await itemsFor(api.owner, org, pending.id)).toEqual([]);
    expect((await feedOf(api.member, org)).items).toEqual([]);
  });
});

test.describe("POST /api/orgs/:org/notifications/seen", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Notifications Seen Org");
  });

  test("marks everything so far read, for that person only", async ({
    api,
  }) => {
    const absence = await requestAbsence(api.member, org, org.ids.member);
    const { seenAt } = await expectJson<{ seenAt: string }>(
      await api.admin.post(org.path("/notifications/seen")),
    );
    expect(seenAt).toMatch(isoTimestamp);
    const feed = await feedOf(api.admin, org);
    expect(feed.seenAt).toBe(seenAt);
    // Reading doesn't remove anything: the request still waits.
    const [item] = feed.items.filter((entry) => entry.id === absence.id);
    expect(item && item.at <= seenAt).toBe(true);
    // Other people's read state is their own.
    expect((await feedOf(api.owner, org)).seenAt).toBeNull();

    const later = await submitExpense(api.member, org);
    const [fresh] = await itemsFor(api.admin, org, later.id);
    expect(fresh && fresh.at > seenAt).toBe(true);

    const { seenAt: again } = await expectJson<{ seenAt: string }>(
      await api.admin.post(org.path("/notifications/seen")),
    );
    expect(again > seenAt).toBe(true);
  });

  test("team members keep their own read state too", async ({ api }) => {
    const { seenAt } = await expectJson<{ seenAt: string }>(
      await api.member.post(org.path("/notifications/seen")),
    );
    expect((await feedOf(api.member, org)).seenAt).toBe(seenAt);
  });
});

test.describe("notifications about expense requests", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeEach(async ({ api }) => {
    org = await createOrg(api, "Notifications Requests Org");
  });

  async function reimbursedWithRequest(
    api: Clients,
    body: Record<string, unknown>,
  ) {
    const expense = await submitExpense(api.member, org);
    await reviewExpense(api, org, expense.id, "approved");
    await reviewExpense(api, org, expense.id, "reimbursed");
    const { expense: asked } = await expectJson(
      await api.member.post(org.path(`/expenses/${expense.id}/requests`), body),
    );
    return asked as { id: string; changeRequest: { id: string } };
  }

  test("administrators see requests to remove or lower expenses", async ({
    api,
  }) => {
    const expense = await reimbursedWithRequest(api, {
      kind: "reduce",
      amount: "10",
      reason: "Partial refund",
    });
    const items = (await itemsFor(api.owner, org, expense.id)).filter(
      (item) => item.event === "requested",
    );
    expect(items).toMatchObject([
      {
        kind: "expense",
        memberId: org.ids.member,
        expense: { amountCents: 1250, comment: "Train ticket" },
      },
    ]);
    expect((items[0] as Notification & { change: unknown }).change).toEqual({
      requestId: expense.changeRequest.id,
      kind: "reduce",
      amountCents: 1000,
      reason: "Partial refund",
      decisionNote: "",
    });
    // The person asking isn't asked to decide.
    expect(
      (await itemsFor(api.member, org, expense.id)).some(
        (item) => item.event === "requested",
      ),
    ).toBe(false);
  });

  test("the requester hears whether it was accepted", async ({ api }) => {
    const expense = await reimbursedWithRequest(api, {
      kind: "remove",
      reason: "Refunded",
    });
    await expectJson(
      await api.admin.post(
        org.path(
          `/expenses/${expense.id}/requests/${expense.changeRequest.id}/decision`,
        ),
        { accept: false, note: "Keep it" },
      ),
    );
    const decided = (await itemsFor(api.member, org, expense.id)).filter(
      (item) => "change" in item,
    );
    expect(decided).toMatchObject([
      {
        event: "rejected",
        reviewerName: "manager@example.com",
        change: { kind: "remove", decisionNote: "Keep it" },
      },
    ]);
    // Decided requests leave the approvers' feed.
    expect(
      (await itemsFor(api.owner, org, expense.id)).filter(
        (item) => "change" in item,
      ),
    ).toEqual([]);
  });

  test("a removed expense still tells its owner", async ({ api }) => {
    const expense = await submitExpense(api.member, org);
    await reviewExpense(api, org, expense.id, "approved");
    const { expense: asked } = await expectJson(
      await api.member.post(org.path(`/expenses/${expense.id}/requests`), {
        kind: "remove",
        reason: "Duplicate",
      }),
    );
    await expectJson(
      await api.admin.post(
        org.path(
          `/expenses/${expense.id}/requests/${asked.changeRequest.id}/decision`,
        ),
        { accept: true, note: "" },
      ),
    );
    const { items } = await feedOf(api.member, org);
    expect(items).toContainEqual(
      expect.objectContaining({
        id: asked.changeRequest.id,
        event: "approved",
        expense: expect.objectContaining({ comment: "Train ticket" }),
      }),
    );
  });
});
