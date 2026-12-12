import {
  type Client,
  type Clients,
  createOrg,
  expect,
  expectError,
  expectJson,
  type TestOrg,
  test,
} from "./fixtures";

/**
 * Requests to remove an approved expense or lower a reimbursed one, and the
 * repayments accepting them creates (`/expenses/:id/requests…`,
 * `/expenses/:id/repayments/:id/repaid`).
 */

// biome-ignore lint/suspicious/noExplicitAny: test bodies are checked by assertions.
type Expense = any;

const SWISS_IBAN = "CH9300762011623852957";
const MEMBER_IBAN = "CH5604835012345678009";

async function addExpense(
  client: Client,
  org: TestOrg,
  overrides: Record<string, string> = {},
): Promise<Expense> {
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

async function review(api: Clients, org: TestOrg, id: string, status: string) {
  const { expense } = await expectJson(
    await api.admin.post(org.path(`/expenses/${id}/review`), {
      status,
      note: "",
    }),
  );
  return expense;
}

/** A team member's expense in the given review status. */
async function memberExpense(
  api: Clients,
  org: TestOrg,
  status: "pending" | "approved" | "reimbursed",
  overrides: Record<string, string> = {},
): Promise<Expense> {
  const expense = await addExpense(api.member, org, overrides);
  if (status === "pending") return expense;
  await review(api, org, expense.id, "approved");
  if (status === "approved") return { ...expense, status };
  return review(api, org, expense.id, "reimbursed");
}

const ask = (
  client: Client,
  org: TestOrg,
  id: string,
  body: Record<string, unknown>,
) => client.post(org.path(`/expenses/${id}/requests`), body);

async function requested(
  client: Client,
  org: TestOrg,
  id: string,
  body: Record<string, unknown>,
): Promise<Expense> {
  const { expense } = await expectJson(await ask(client, org, id, body));
  return expense;
}

const decide = (
  client: Client,
  org: TestOrg,
  expense: Expense,
  body: { accept: boolean; note: string },
) =>
  client.post(
    org.path(
      `/expenses/${expense.id}/requests/${expense.changeRequest.id}/decision`,
    ),
    body,
  );

async function listed(client: Client, org: TestOrg, id: string) {
  const { expenses } = await expectJson<{ expenses: Expense[] }>(
    await client.get(org.path("/expenses")),
  );
  return expenses.find((expense) => expense.id === id);
}

test.describe("expense requests: access", { tag: "@api" }, () => {
  let org: TestOrg;
  let expense: Expense;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Requests Access Org");
    const reimbursed = await memberExpense(api, org, "reimbursed");
    expense = await requested(api.member, org, reimbursed.id, {
      kind: "reduce",
      amount: "10",
      reason: "Discount",
    });
    await expectJson(
      await decide(api.admin, org, expense, { accept: true, note: "" }),
    );
    // A second request stays pending for the routes below.
    expense = await requested(api.member, org, reimbursed.id, {
      kind: "remove",
      reason: "Refunded",
    });
  });

  const routes = (client: Client) => {
    const base = `/expenses/${expense.id}`;
    const requestId = expense.changeRequest.id;
    const repaymentId = expense.repayments[0].id;
    return [
      client.post(org.path(`${base}/requests`), {
        kind: "remove",
        reason: "x",
      }),
      client.delete(org.path(`${base}/requests/${requestId}`)),
      client.post(org.path(`${base}/requests/${requestId}/decision`), {
        accept: true,
        note: "",
      }),
      client.post(org.path(`${base}/repayments/${repaymentId}/repaid`)),
    ];
  };

  test("every route needs a session", async ({ api }) => {
    for (const response of await Promise.all(routes(api.anonymous)))
      await expectError(response, 401, "Sign in to use the planner.");
  });

  test("non-members get 404 for every route", async ({ api }) => {
    for (const response of await Promise.all(routes(api.outsider)))
      await expectError(response, 404, "Organization not found.");
    expect((await listed(api.member, org, expense.id)).changeRequest).toEqual(
      expense.changeRequest,
    );
  });

  test("without the expenses feature every route is refused", async ({
    api,
  }) => {
    await expectJson(
      await api.owner.put(org.path(`/members/${org.ids.member}/features`), {
        enabled: [],
        disabled: ["expenses"],
      }),
    );
    try {
      // Asking for a change and withdrawing it.
      const responses = await Promise.all(routes(api.member).slice(0, 2));
      expect(responses).toHaveLength(2);
      for (const response of responses)
        await expectError(
          response,
          403,
          "Expenses is turned off for you in this organization.",
        );
    } finally {
      await expectJson(
        await api.owner.put(org.path(`/members/${org.ids.member}/features`), {
          enabled: [],
          disabled: [],
        }),
      );
    }
  });
});

test.describe("POST /expenses/:expenseId/requests", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Requests Ask Org");
  });

  test("the owner asks to remove an approved expense", async ({ api }) => {
    const expense = await memberExpense(api, org, "approved");
    const updated = await requested(api.member, org, expense.id, {
      kind: "remove",
      reason: "  Bought it twice  ",
    });
    expect(updated).toMatchObject({
      id: expense.id,
      status: "approved",
      changeRequest: {
        kind: "remove",
        amountCents: null,
        reason: "Bought it twice",
      },
      repayments: [],
    });
    expect(updated.changeRequest.id).toMatch(/^expense-request-/);
    // Everyone who can see the expense sees the request.
    for (const client of [api.member, api.admin])
      expect((await listed(client, org, expense.id)).changeRequest).toEqual(
        updated.changeRequest,
      );
  });

  test("a reimbursed expense can be lowered or removed", async ({ api }) => {
    const expense = await memberExpense(api, org, "reimbursed");
    const lower = await requested(api.member, org, expense.id, {
      kind: "reduce",
      amount: "10,40",
      reason: "Partial refund",
    });
    expect(lower.changeRequest).toMatchObject({
      kind: "reduce",
      amountCents: 1040,
    });
    // Administrators may ask on someone's behalf.
    const other = await memberExpense(api, org, "reimbursed");
    expect(
      (
        await requested(api.admin, org, other.id, {
          kind: "remove",
          reason: "Duplicate",
        })
      ).changeRequest.kind,
    ).toBe("remove");
  });

  test("only approved or paid expenses take requests", async ({ api }) => {
    const pending = await memberExpense(api, org, "pending");
    await expectError(
      await ask(api.member, org, pending.id, {
        kind: "remove",
        reason: "x",
      }),
      409,
      "This expense isn't approved: change or remove it directly.",
    );
    const approved = await memberExpense(api, org, "approved");
    await expectError(
      await ask(api.member, org, approved.id, {
        kind: "reduce",
        amount: "5",
        reason: "x",
      }),
      409,
      "This expense isn't paid yet: edit it instead, and it goes back for approval.",
    );
  });

  test("one request at a time", async ({ api }) => {
    const expense = await memberExpense(api, org, "approved");
    await requested(api.member, org, expense.id, {
      kind: "remove",
      reason: "First",
    });
    await expectError(
      await ask(api.member, org, expense.id, {
        kind: "remove",
        reason: "Second",
      }),
      409,
      "A request for this expense is already waiting for a decision.",
    );
  });

  test("a lower amount must be lower and given", async ({ api }) => {
    const expense = await memberExpense(api, org, "reimbursed");
    for (const amount of ["12.50", "20"])
      await expectError(
        await ask(api.member, org, expense.id, {
          kind: "reduce",
          amount,
          reason: "x",
        }),
        400,
        "Ask for less than CHF 12.50. To claim more, submit another expense.",
      );
    for (const amount of [undefined, "0"])
      await expectError(
        await ask(api.member, org, expense.id, {
          kind: "reduce",
          amount,
          reason: "x",
        }),
        400,
        "Enter the lower amount you're asking for.",
      );
    await expectError(
      await ask(api.member, org, expense.id, {
        kind: "remove",
        reason: "   ",
      }),
      400,
      "Say why in up to 500 characters.",
    );
    await expectError(
      await ask(api.member, org, expense.id, { kind: "refund", reason: "x" }),
      422,
    );
  });

  test("other people's and unknown expenses are 404", async ({ api }) => {
    const admins = await addExpense(api.admin, org);
    await review(api, org, admins.id, "approved");
    await expectError(
      await ask(api.member, org, admins.id, { kind: "remove", reason: "x" }),
      404,
      "Expense not found.",
    );
    await expectError(
      await ask(api.member, org, "expense-unknown", {
        kind: "remove",
        reason: "x",
      }),
      404,
      "Expense not found.",
    );
  });
});

test.describe("DELETE /expenses/:expenseId/requests/:requestId", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Requests Withdraw Org");
  });

  test("the owner withdraws a waiting request", async ({ api }) => {
    const expense = await requested(
      api.member,
      org,
      (await memberExpense(api, org, "approved")).id,
      { kind: "remove", reason: "Changed my mind" },
    );
    const { expense: after } = await expectJson(
      await api.member.delete(
        org.path(
          `/expenses/${expense.id}/requests/${expense.changeRequest.id}`,
        ),
      ),
    );
    expect(after).toMatchObject({ status: "approved", changeRequest: null });
    // A new request can follow.
    await requested(api.member, org, expense.id, {
      kind: "remove",
      reason: "Again",
    });
  });

  test("decided and unknown requests can't be withdrawn", async ({ api }) => {
    const expense = await requested(
      api.member,
      org,
      (await memberExpense(api, org, "reimbursed")).id,
      { kind: "remove", reason: "Refunded" },
    );
    await expectJson(
      await decide(api.admin, org, expense, { accept: false, note: "No" }),
    );
    const path = `/expenses/${expense.id}/requests/${expense.changeRequest.id}`;
    // Declined requests stay on record but aren't pending any more.
    await expectError(
      await api.member.delete(org.path(path)),
      409,
      "This request has already been decided.",
    );
    await expectError(
      await api.member.delete(
        org.path(`/expenses/${expense.id}/requests/expense-request-unknown`),
      ),
      404,
      "Request not found.",
    );
  });
});

test.describe("POST /expenses/:expenseId/requests/:requestId/decision", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Requests Decision Org");
  });

  test("accepting the removal of an unpaid expense deletes it", async ({
    api,
  }) => {
    const expense = await requested(
      api.member,
      org,
      (await memberExpense(api, org, "approved")).id,
      { kind: "remove", reason: "Duplicate" },
    );
    expect(
      await expectJson(
        await decide(api.admin, org, expense, { accept: true, note: "" }),
      ),
    ).toEqual({ expense: null });
    expect(await listed(api.admin, org, expense.id)).toBeUndefined();
  });

  test("accepting for a paid expense records what is owed back", async ({
    api,
  }) => {
    const lower = await requested(
      api.member,
      org,
      (await memberExpense(api, org, "reimbursed")).id,
      { kind: "reduce", amount: "10", reason: "Discount" },
    );
    const { expense } = await expectJson(
      await decide(api.admin, org, lower, { accept: true, note: "" }),
    );
    expect(expense).toMatchObject({
      status: "reimbursed",
      amountCents: 1250,
      changeRequest: null,
      repayments: [
        {
          amountCents: 250,
          currency: "CHF",
          reason: "Discount",
          settledCents: 0,
          repaidAt: null,
        },
      ],
    });

    // Removing the rest owes back what is still claimed.
    const removal = await requested(api.member, org, expense.id, {
      kind: "remove",
      reason: "Refunded in full",
    });
    const { expense: removed } = await expectJson(
      await decide(api.admin, org, removal, { accept: true, note: "" }),
    );
    expect(
      removed.repayments.map((r: { amountCents: number }) => r.amountCents),
    ).toEqual([250, 1000]);
    // Nothing is left to ask about.
    await expectError(
      await ask(api.member, org, expense.id, { kind: "remove", reason: "x" }),
      409,
      "Nothing is left to claim on this expense.",
    );
  });

  test("an expense with money owed back stays as it is", async ({ api }) => {
    const removal = await requested(
      api.member,
      org,
      (await memberExpense(api, org, "reimbursed")).id,
      { kind: "remove", reason: "Refunded" },
    );
    await expectJson(
      await decide(api.admin, org, removal, { accept: true, note: "" }),
    );
    const path = org.path(`/expenses/${removal.id}`);
    await expectError(
      await api.admin.post(`${path}/review`, { status: "pending", note: "" }),
      409,
      "Money is owed back on this expense, so it stays reimbursed.",
    );
    await expectError(
      await api.admin.delete(path),
      409,
      "Money is owed back on this expense, so it stays on record.",
    );
    await expectError(
      await api.admin.fetch(path, {
        method: "PUT",
        multipart: {
          date: "2026-03-14",
          amount: "1",
          currency: "CHF",
          comment: "Train ticket",
        },
      }),
      409,
      "Money is owed back on this expense, so its amount and currency can't change.",
    );
  });

  test("declining needs a reason and keeps the expense", async ({ api }) => {
    const expense = await requested(
      api.member,
      org,
      (await memberExpense(api, org, "approved")).id,
      { kind: "remove", reason: "Please" },
    );
    await expectError(
      await decide(api.admin, org, expense, { accept: false, note: " " }),
      400,
      "Say why the request is declined.",
    );
    const { expense: kept } = await expectJson(
      await decide(api.admin, org, expense, {
        accept: false,
        note: "It was a business trip",
      }),
    );
    expect(kept).toMatchObject({ status: "approved", changeRequest: null });
    await expectError(
      await decide(api.admin, org, expense, { accept: true, note: "" }),
      409,
      "This request has already been decided.",
    );
  });

  test("only administrators decide", async ({ api }) => {
    const expense = await requested(
      api.member,
      org,
      (await memberExpense(api, org, "approved")).id,
      { kind: "remove", reason: "Please" },
    );
    await expectError(
      await decide(api.member, org, expense, { accept: true, note: "" }),
      403,
      "Only organization administrators may decide on expense requests.",
    );
    await expectError(
      await api.admin.post(
        org.path(
          `/expenses/${expense.id}/requests/expense-request-unknown/decision`,
        ),
        { accept: true, note: "" },
      ),
      404,
      "Request not found.",
    );
    expect((await listed(api.member, org, expense.id)).changeRequest).toEqual(
      expense.changeRequest,
    );
  });
});

test.describe("POST /expenses/:expenseId/repayments/:repaymentId/repaid", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  let expense: Expense;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Repaid Org");
    const removal = await requested(
      api.member,
      org,
      (await memberExpense(api, org, "reimbursed")).id,
      { kind: "remove", reason: "Refunded" },
    );
    expense = (
      await expectJson(
        await decide(api.admin, org, removal, { accept: true, note: "" }),
      )
    ).expense;
  });

  const repaid = (client: Client, repaymentId = expense.repayments[0].id) =>
    client.post(
      org.path(`/expenses/${expense.id}/repayments/${repaymentId}/repaid`),
    );

  test("only administrators record repayments", async ({ api }) => {
    await expectError(
      await repaid(api.member),
      403,
      "Only organization administrators may record repayments.",
    );
    await expectError(
      await repaid(api.admin, "repayment-unknown"),
      404,
      "Repayment not found.",
    );
  });

  test("settles the rest once", async ({ api }) => {
    const { expense: after } = await expectJson(await repaid(api.admin));
    expect(after.repayments[0]).toMatchObject({
      amountCents: 1250,
      settledCents: 1250,
    });
    expect(after.repayments[0].repaidAt).toBeTruthy();
    await expectError(
      await repaid(api.admin),
      409,
      "This repayment is already settled.",
    );
  });
});

test.describe("money owed back in payment and accounting files", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Offset Org");
    await expectJson(
      await api.admin.put(org.path("/finance"), {
        iban: SWISS_IBAN,
        bic: null,
        expenseAccount: "6500",
        payableAccount: "2030",
        datevConsultant: null,
        datevClient: null,
        fiscalYearStartMonth: 1,
        accountLength: 4,
      }),
    );
    await expectJson(
      await api.admin.put(
        org.path(`/members/${org.ids.member}/payment-details`),
        {
          iban: MEMBER_IBAN,
          bic: null,
          street: "Bahnhofstrasse 1",
          postalCode: "8001",
          town: "Zürich",
          country: "CH",
        },
      ),
    );
  });

  test("is kept from the next transfer and settled when paid", async ({
    api,
  }) => {
    const lower = await requested(
      api.member,
      org,
      (await memberExpense(api, org, "reimbursed")).id,
      { kind: "reduce", amount: "9.50", reason: "Discount" },
    );
    const { expense: corrected } = await expectJson(
      await decide(api.admin, org, lower, { accept: true, note: "" }),
    );
    const next = await memberExpense(api, org, "approved", {
      date: "2070-02-01",
      amount: "20",
    });

    const xml = await api.admin.get(org.path("/expenses/report"), {
      format: "pain001",
      from: "2070-01-01",
      to: "2070-12-31",
    });
    expect(xml.status()).toBe(200);
    const body = await xml.text();
    expect(body).toContain('<InstdAmt Ccy="CHF">17.00</InstdAmt>');
    expect(body).toContain("less 3.00 owed back");

    await review(api, org, next.id, "reimbursed");
    const settled = await listed(api.member, org, corrected.id);
    expect(settled.repayments[0]).toMatchObject({
      amountCents: 300,
      settledCents: 300,
      repaidAt: null,
    });
  });

  test("is reversed in the journal", async ({ api }) => {
    const removal = await requested(
      api.member,
      org,
      (await memberExpense(api, org, "reimbursed")).id,
      { kind: "remove", reason: "Refunded" },
    );
    const { expense } = await expectJson(
      await decide(api.admin, org, removal, { accept: true, note: "" }),
    );
    const today = expense.repayments[0].createdAt.slice(0, 10);
    // Voucher numbers keep the last 36 characters, as DATEV allows.
    const response = await api.admin.get(org.path("/expenses/report"), {
      format: "journal",
      from: today,
      to: today,
    });
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(
      `"${today}","${expense.repayments[0].id.slice(-36)}","Owed back by member@example.com: Refunded","2030","6500","12.50","CHF"`,
    );
  });
});
