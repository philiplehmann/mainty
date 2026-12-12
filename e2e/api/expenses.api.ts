import type { APIResponse } from "@playwright/test";
import {
  type Client,
  type Clients,
  createOrg,
  expect,
  expectError,
  expectJson,
  newMember,
  type TestOrg,
  test,
  uid,
} from "./fixtures";

/** Receipt files, small but recognized by their content. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n",
);
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
  Buffer.from("JFIF\0"),
  Buffer.from([1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]),
]);
const WEBP = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.from([0x1a, 0, 0, 0]),
  Buffer.from("WEBPVP8 "),
  Buffer.alloc(18),
]);
const HEIC = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from("ftypheic"),
  Buffer.from([0, 0, 0, 0]),
  Buffer.from("mif1heic"),
  Buffer.alloc(40),
]);
const GIF = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(20)]);
const TEXT = Buffer.from("Not a receipt, just some text.\n");
const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

type Upload = { name: string; mimeType: string; buffer: Buffer };
type Form = Record<string, string | Upload>;

const upload = (buffer: Buffer, name: string, mimeType: string): Upload => ({
  name,
  mimeType,
  buffer,
});

/** A valid expense form; `undefined` overrides leave a field out. */
function expenseForm(
  overrides: Record<string, string | Upload | undefined> = {},
) {
  const form: Record<string, string | Upload | undefined> = {
    date: "2026-03-14",
    amount: "12.50",
    currency: "CHF",
    comment: "Train ticket",
    ...overrides,
  };
  return Object.fromEntries(
    Object.entries(form).filter(([, value]) => value !== undefined),
  ) as Form;
}

const submit = (client: Client, org: TestOrg, form: Form) =>
  client.fetch(org.path("/expenses"), { method: "POST", multipart: form });

const change = (client: Client, org: TestOrg, id: string, form: Form) =>
  client.fetch(org.path(`/expenses/${id}`), { method: "PUT", multipart: form });

// biome-ignore lint/suspicious/noExplicitAny: test bodies are checked by assertions.
type Expense = any;

async function addExpense(
  client: Client,
  org: TestOrg,
  overrides: Record<string, string | Upload | undefined> = {},
): Promise<Expense> {
  const { expense } = await expectJson(
    await submit(client, org, expenseForm(overrides)),
  );
  return expense;
}

async function reviewAs(
  api: Clients,
  org: TestOrg,
  id: string,
  status: string,
  note = status === "rejected" ? "Missing receipt" : "",
): Promise<Expense> {
  const { expense } = await expectJson(
    await api.admin.post(org.path(`/expenses/${id}/review`), { status, note }),
  );
  return expense;
}

async function listIds(client: Client, org: TestOrg, memberId?: string) {
  const { expenses } = await expectJson<{ expenses: Expense[] }>(
    await client.get(
      org.path("/expenses"),
      memberId ? { memberId } : undefined,
    ),
  );
  return expenses.map((expense) => expense.id as string);
}

async function findExpense(api: Clients, org: TestOrg, id: string) {
  const { expenses } = await expectJson<{ expenses: Expense[] }>(
    await api.admin.get(org.path("/expenses")),
  );
  return expenses.find((expense) => expense.id === id);
}

const report = (
  client: Client,
  org: TestOrg,
  params: Record<string, string | undefined>,
) => client.get(org.path("/expenses/report"), params);

/** CSV rows without the BOM, each split into its unquoted cells. */
async function csvRows(response: APIResponse) {
  const text = (await response.text()).replace(/^﻿/, "");
  return text
    .trim()
    .split("\r\n")
    .map((row) =>
      row
        .slice(1, -1)
        .split('","')
        .map((cell) => cell.replaceAll('""', '"')),
    );
}

/** The expense IDs (last column) of a CSV report. */
async function csvIds(response: APIResponse) {
  return (await csvRows(response)).slice(1).map((row) => row.at(-1));
}

function expectDownload(
  response: APIResponse,
  type: string,
  fileName: string | RegExp,
) {
  expect(response.status()).toBe(200);
  const headers = response.headers();
  expect(headers["content-type"]).toBe(type);
  expect(headers["cache-control"]).toBe("private, no-store");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  const disposition = headers["content-disposition"];
  if (typeof fileName === "string")
    expect(disposition).toBe(`attachment; filename="${fileName}"`);
  else expect(disposition).toMatch(fileName);
}

type FinanceSettings = {
  iban: string | null;
  bic: string | null;
  expenseAccount: string | null;
  payableAccount: string | null;
  datevConsultant: number | null;
  datevClient: number | null;
  fiscalYearStartMonth: number;
  accountLength: number;
};

const noFinance: FinanceSettings = {
  iban: null,
  bic: null,
  expenseAccount: null,
  payableAccount: null,
  datevConsultant: null,
  datevClient: null,
  fiscalYearStartMonth: 1,
  accountLength: 4,
};

async function saveFinance(
  api: Clients,
  org: TestOrg,
  settings: Partial<typeof noFinance> = {},
) {
  await expectJson(
    await api.admin.put(org.path("/finance"), { ...noFinance, ...settings }),
  );
}

/** A roster entry without an account, named uniquely, as a payee. */
async function addPayee(
  api: Clients,
  org: TestOrg,
  details?: { iban: string; bic?: string | null },
) {
  const member = newMember({ name: uid("Payee") });
  await expectJson(await api.owner.post(org.path("/team"), member));
  if (details)
    await expectJson(
      await api.admin.put(org.path(`/members/${member.id}/payment-details`), {
        bic: null,
        street: "Bahnhofstrasse 1",
        postalCode: "8001",
        town: "Zürich",
        country: "CH",
        ...details,
      }),
    );
  return member;
}

/** An expense for `memberId` in the given review status. */
async function expenseIn(
  api: Clients,
  org: TestOrg,
  status: string,
  overrides: Record<string, string> = {},
) {
  const expense = await addExpense(api.admin, org, overrides);
  if (status === "pending") return expense;
  if (status === "reimbursed") await reviewAs(api, org, expense.id, "approved");
  return reviewAs(api, org, expense.id, status);
}

const SWISS_IBAN = "CH9300762011623852957";
const GERMAN_IBAN = "DE89370400440532013000";

test.describe("expenses: access", { tag: "@api" }, () => {
  let org: TestOrg;
  let expenseId: string;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Access Org");
    expenseId = (
      await addExpense(api.member, org, {
        receipt: upload(PNG, "r.png", "image/png"),
      })
    ).id;
  });

  test("every route needs a session", async ({ api }) => {
    const { anonymous } = api;
    for (const response of [
      await anonymous.get(org.path("/expenses")),
      await report(anonymous, org, { format: "csv" }),
      await anonymous.get(org.path("/expenses/exchange-rates")),
      await submit(anonymous, org, expenseForm()),
      await change(anonymous, org, expenseId, expenseForm()),
      await anonymous.delete(org.path(`/expenses/${expenseId}`)),
      await anonymous.post(org.path(`/expenses/${expenseId}/review`), {
        status: "approved",
        note: "",
      }),
      await anonymous.get(org.path(`/expenses/${expenseId}/receipt`)),
    ])
      await expectError(response, 401, "Sign in to use the planner.");
  });

  test("non-members get 404 for every route", async ({ api }) => {
    const { outsider } = api;
    for (const response of [
      await outsider.get(org.path("/expenses")),
      await report(outsider, org, { format: "csv" }),
      await outsider.get(org.path("/expenses/exchange-rates")),
      await submit(outsider, org, expenseForm()),
      await change(outsider, org, expenseId, expenseForm()),
      await outsider.delete(org.path(`/expenses/${expenseId}`)),
      await outsider.post(org.path(`/expenses/${expenseId}/review`), {
        status: "approved",
        note: "",
      }),
      await outsider.get(org.path(`/expenses/${expenseId}/receipt`)),
    ])
      await expectError(response, 404, "Organization not found.");
    // Nothing changed.
    expect(await findExpense(api, org, expenseId)).toMatchObject({
      status: "pending",
      amountCents: 1250,
    });
  });

  test("an unknown organization is 404", async ({ api }) => {
    await expectError(
      await api.owner.get("/api/orgs/no-such-org/expenses"),
      404,
      "Organization not found.",
    );
  });
});

test.describe("GET /expenses", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense List Org");
  });

  test("team members see only their own expenses", async ({ api }) => {
    const own = await addExpense(api.member, org);
    const other = await addExpense(api.admin, org);
    const ids = await listIds(api.member, org);
    expect(ids).toContain(own.id);
    expect(ids).not.toContain(other.id);
    // Asking for their own ID explicitly is allowed.
    expect(await listIds(api.member, org, org.ids.member)).toContain(own.id);
  });

  test("team members may not ask for someone else's expenses", async ({
    api,
  }) => {
    await expectError(
      await api.member.get(org.path("/expenses"), { memberId: org.ids.admin }),
      403,
      "Team members may only see their own expenses.",
    );
  });

  test("administrators see everyone's expenses or one member's", async ({
    api,
  }) => {
    const mine = await addExpense(api.member, org);
    const admins = await addExpense(api.admin, org);
    for (const client of [api.admin, api.owner]) {
      const all = await listIds(client, org);
      expect(all).toEqual(expect.arrayContaining([mine.id, admins.id]));
      const filtered = await listIds(client, org, org.ids.member);
      expect(filtered).toContain(mine.id);
      expect(filtered).not.toContain(admins.id);
    }
    // An unknown member simply has no expenses.
    expect(await listIds(api.admin, org, uid("nobody"))).toEqual([]);
  });

  test("lists the newest date first with every field", async ({ api }) => {
    const older = await addExpense(api.member, org, { date: "2019-01-01" });
    const newer = await addExpense(api.member, org, { date: "2019-01-02" });
    const { expenses } = await expectJson(
      await api.member.get(org.path("/expenses")),
    );
    const ids = expenses.map((expense: Expense) => expense.id);
    expect(ids.indexOf(newer.id)).toBeLessThan(ids.indexOf(older.id));
    expect(expenses.find((e: Expense) => e.id === older.id)).toEqual({
      id: older.id,
      memberId: org.ids.member,
      date: "2019-01-01",
      amountCents: 1250,
      currency: "CHF",
      comment: "Train ticket",
      status: "pending",
      reviewNote: "",
      reviewedBy: null,
      reviewedAt: null,
      receipt: null,
      changeRequest: null,
      repayments: [],
      createdAt: older.createdAt,
    });
  });

  test("rejects an invalid member ID", async ({ api }) => {
    for (const memberId of ["", "x".repeat(121)])
      await expectError(
        await api.admin.get(org.path("/expenses"), { memberId }),
        422,
      );
  });
});

test.describe("POST /expenses", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Submit Org");
  });

  test("a team member submits their own expense", async ({ api }) => {
    const id = uid("expense");
    const { expense } = await expectJson(
      await submit(
        api.member,
        org,
        expenseForm({ id, comment: "  Taxi to the client  " }),
      ),
    );
    expect(expense).toEqual({
      id,
      memberId: org.ids.member,
      date: "2026-03-14",
      amountCents: 1250,
      currency: "CHF",
      comment: "Taxi to the client",
      status: "pending",
      reviewNote: "",
      reviewedBy: null,
      reviewedAt: null,
      receipt: null,
      changeRequest: null,
      repayments: [],
      createdAt: expect.any(String),
    });
    expect(await findExpense(api, org, id)).toEqual(expense);
  });

  test("generates an ID when none is given", async ({ api }) => {
    const expense = await addExpense(api.member, org);
    expect(expense.id).toMatch(/^expense-[0-9a-f-]{36}$/);
  });

  test("accepts amounts with a comma, one or no decimals", async ({ api }) => {
    for (const [amount, cents] of [
      ["12,5", 1250],
      ["7", 700],
      ["0.01", 1],
      ["1000000", 100_000_000],
      ["0003,99", 399],
    ] as const) {
      const expense = await addExpense(api.member, org, { amount });
      expect(expense.amountCents).toBe(cents);
    }
  });

  test("accepts each of the organization's currencies", async ({ api }) => {
    for (const currency of ["CHF", "EUR", "USD", "GBP"]) {
      const expense = await addExpense(api.member, org, { currency });
      expect(expense.currency).toBe(currency);
    }
  });

  test("administrators submit expenses for other members", async ({ api }) => {
    for (const client of [api.admin, api.owner]) {
      const expense = await addExpense(client, org, {
        memberId: org.ids.member,
      });
      expect(expense.memberId).toBe(org.ids.member);
      expect(await listIds(api.member, org)).toContain(expense.id);
    }
    // Without a member ID it's their own.
    expect((await addExpense(api.admin, org)).memberId).toBe(org.ids.admin);
  });

  test("team members may not submit for someone else", async ({ api }) => {
    await expectError(
      await submit(api.member, org, expenseForm({ memberId: org.ids.admin })),
      403,
      "Team members may only submit their own expenses.",
    );
  });

  test("an unknown member is 404", async ({ api }) => {
    await expectError(
      await submit(api.admin, org, expenseForm({ memberId: uid("nobody") })),
      404,
      "Team member not found.",
    );
  });

  test("rejects an impossible date", async ({ api }) => {
    await expectError(
      await submit(api.member, org, expenseForm({ date: "2026-02-30" })),
      400,
      "Choose a valid date.",
    );
  });

  test("rejects amounts out of range", async ({ api }) => {
    for (const amount of ["0", "0.00", "0,00", "1000000.01"])
      await expectError(
        await submit(api.member, org, expenseForm({ amount })),
        400,
        "Enter an amount between 0.01 and 1,000,000.",
      );
  });

  test("rejects a currency the organization doesn't offer", async ({ api }) => {
    await expectError(
      await submit(api.member, org, expenseForm({ currency: "JPY" })),
      400,
      "JPY isn't one of the organization's expense currencies.",
    );
  });

  test("rejects a blank comment", async ({ api }) => {
    await expectError(
      await submit(api.member, org, expenseForm({ comment: "   " })),
      400,
      "Describe the expense in up to 500 characters.",
    );
  });

  test("validates the form fields", async ({ api }) => {
    for (const overrides of [
      { date: undefined },
      { amount: undefined },
      { currency: undefined },
      { comment: undefined },
      { date: "14.03.2026" },
      { date: "2026-3-14" },
      { amount: "abc" },
      { amount: "-5" },
      { amount: "1.234" },
      { amount: "12345678" },
      { amount: "1 000" },
      { currency: "chf" },
      { currency: "CHFF" },
      { comment: "" },
      { comment: "x".repeat(501) },
      { id: "" },
      { id: "x".repeat(121) },
      { memberId: "x".repeat(121) },
      { removeReceipt: "yes" },
      { receipt: "not a file" },
    ])
      await expectError(
        await submit(api.member, org, expenseForm(overrides)),
        422,
      );
    expect(
      (await addExpense(api.member, org, { comment: "x".repeat(500) })).comment,
    ).toHaveLength(500);
  });

  test("stores receipts of every supported type, by content", async ({
    api,
  }) => {
    for (const [buffer, name, type] of [
      [PDF, "receipt.pdf", "application/pdf"],
      [PNG, "receipt.png", "image/png"],
      [JPEG, "receipt.jpg", "image/jpeg"],
      [WEBP, "receipt.webp", "image/webp"],
      [HEIC, "receipt.heic", "image/heic"],
    ] as const) {
      // The browser's type is ignored.
      const expense = await addExpense(api.member, org, {
        receipt: upload(buffer, name, "application/octet-stream"),
      });
      expect(expense.receipt).toEqual({ name, type, size: buffer.length });
      const response = await api.member.get(
        org.path(`/expenses/${expense.id}/receipt`),
      );
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toBe(type);
      expect(Buffer.from(await response.body()).equals(buffer)).toBe(true);
    }
  });

  test("cleans the receipt's file name", async ({ api }) => {
    const expense = await addExpense(api.member, org, {
      receipt: upload(PDF, "scans/2026/Quittung Zürich.pdf", "application/pdf"),
    });
    expect(expense.receipt.name).toBe("Quittung Zürich.pdf");
  });

  test("refuses receipts of other types with 415", async ({ api }) => {
    for (const [buffer, name, type] of [
      [TEXT, "receipt.txt", "text/plain"],
      [TEXT, "receipt.pdf", "application/pdf"],
      [GIF, "receipt.gif", "image/gif"],
    ] as const)
      await expectError(
        await submit(
          api.member,
          org,
          expenseForm({ receipt: upload(buffer, name, type) }),
        ),
        415,
        "Upload the receipt as a PDF, JPEG, PNG, WebP or HEIC file.",
      );
  });

  test("refuses receipts over 10 MB with 413", async ({ api }) => {
    const big = Buffer.alloc(MAX_RECEIPT_BYTES + 1);
    PNG.copy(big);
    await expectError(
      await submit(
        api.member,
        org,
        expenseForm({ receipt: upload(big, "big.png", "image/png") }),
      ),
      413,
      "Receipts may be at most 10 MB.",
    );
  });

  test("refuses an empty receipt", async ({ api }) => {
    await expectError(
      await submit(
        api.member,
        org,
        expenseForm({
          receipt: upload(Buffer.alloc(0), "empty.pdf", "application/pdf"),
        }),
      ),
      400,
      "The receipt file is empty.",
    );
  });

  test("nothing is saved when the receipt is refused", async ({ api }) => {
    const id = uid("expense");
    await expectError(
      await submit(
        api.member,
        org,
        expenseForm({ id, receipt: upload(TEXT, "a.txt", "text/plain") }),
      ),
      415,
    );
    expect(await findExpense(api, org, id)).toBeUndefined();
  });

  test("refuses an expense ID that is already in use", async ({ api }) => {
    // Regression: the primary-key violation used to answer 500.
    const expense = await addExpense(api.member, org);
    await expectError(
      await submit(api.member, org, expenseForm({ id: expense.id })),
      409,
      /already in use/,
    );
  });
});

test.describe("PUT /expenses/:expenseId", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Edit Org");
  });

  test("a team member edits their own pending expense", async ({ api }) => {
    const expense = await addExpense(api.member, org);
    const { expense: updated } = await expectJson(
      await change(
        api.member,
        org,
        expense.id,
        expenseForm({
          date: "2026-04-01",
          amount: "99,90",
          currency: "EUR",
          comment: " Hotel ",
          // Ignored on edits: the expense keeps its ID and member.
          id: uid("other"),
          memberId: org.ids.admin,
        }),
      ),
    );
    expect(updated).toEqual({
      ...expense,
      date: "2026-04-01",
      amountCents: 9990,
      currency: "EUR",
      comment: "Hotel",
    });
    expect(await findExpense(api, org, expense.id)).toEqual(updated);
  });

  test("an unknown expense is 404", async ({ api }) => {
    await expectError(
      await change(api.admin, org, uid("expense"), expenseForm()),
      404,
      "Expense not found.",
    );
  });

  test("team members can't see other people's expenses", async ({ api }) => {
    const expense = await addExpense(api.admin, org);
    await expectError(
      await change(api.member, org, expense.id, expenseForm({ amount: "1" })),
      404,
      "Expense not found.",
    );
    expect((await findExpense(api, org, expense.id)).amountCents).toBe(1250);
  });

  test("team members can't change reimbursed expenses", async ({ api }) => {
    const expense = await addExpense(api.member, org);
    await reviewAs(api, org, expense.id, "approved");
    await reviewAs(api, org, expense.id, "reimbursed");
    await expectError(
      await change(api.member, org, expense.id, expenseForm({ amount: "1" })),
      403,
      "Reimbursed expenses can only be changed by an administrator.",
    );
    expect(await findExpense(api, org, expense.id)).toMatchObject({
      amountCents: 1250,
      status: "reimbursed",
    });
  });

  test("a team member's change to an approved expense asks for approval again", async ({
    api,
  }) => {
    const expense = await addExpense(api.member, org);
    await reviewAs(api, org, expense.id, "approved");
    const { expense: updated } = await expectJson(
      await change(api.member, org, expense.id, expenseForm({ amount: "20" })),
    );
    expect(updated).toMatchObject({
      amountCents: 2000,
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
    });
  });

  test("saving an approved expense unchanged keeps the approval", async ({
    api,
  }) => {
    const expense = await addExpense(api.member, org);
    await reviewAs(api, org, expense.id, "approved");
    const { expense: updated } = await expectJson(
      await change(api.member, org, expense.id, expenseForm()),
    );
    expect(updated).toMatchObject({ amountCents: 1250, status: "approved" });
  });

  test("administrators change approved expenses without resetting them", async ({
    api,
  }) => {
    const expense = await addExpense(api.member, org);
    const approved = await reviewAs(api, org, expense.id, "approved");
    const { expense: updated } = await expectJson(
      await change(api.admin, org, expense.id, expenseForm({ amount: "20" })),
    );
    expect(updated).toMatchObject({
      amountCents: 2000,
      status: "approved",
      reviewedBy: org.ids.admin,
      reviewedAt: approved.reviewedAt,
    });
  });

  test("a team member's edit sends a rejected expense back for review", async ({
    api,
  }) => {
    const expense = await addExpense(api.member, org);
    const rejected = await reviewAs(api, org, expense.id, "rejected", "No");
    expect(rejected).toMatchObject({ status: "rejected", reviewNote: "No" });
    const { expense: updated } = await expectJson(
      await change(api.member, org, expense.id, expenseForm({ amount: "15" })),
    );
    expect(updated).toMatchObject({
      amountCents: 1500,
      status: "pending",
      reviewNote: "",
      reviewedBy: null,
      reviewedAt: null,
    });
    expect(await findExpense(api, org, expense.id)).toEqual(updated);
  });

  test("an administrator's edit keeps a rejected expense rejected", async ({
    api,
  }) => {
    const expense = await addExpense(api.member, org);
    await reviewAs(api, org, expense.id, "rejected", "No");
    const { expense: updated } = await expectJson(
      await change(api.admin, org, expense.id, expenseForm({ amount: "15" })),
    );
    expect(updated).toMatchObject({
      amountCents: 1500,
      status: "rejected",
      reviewNote: "No",
    });
  });

  test("keeps, replaces and removes the receipt", async ({ api }) => {
    const expense = await addExpense(api.member, org, {
      receipt: upload(PNG, "first.png", "image/png"),
    });
    const receiptPath = org.path(`/expenses/${expense.id}/receipt`);

    // Without a file or removeReceipt the receipt stays.
    const kept = await expectJson(
      await change(
        api.member,
        org,
        expense.id,
        expenseForm({ removeReceipt: "false" }),
      ),
    );
    expect(kept.expense.receipt).toEqual({
      name: "first.png",
      type: "image/png",
      size: PNG.length,
    });

    // A new file replaces it.
    const replaced = await expectJson(
      await change(
        api.member,
        org,
        expense.id,
        expenseForm({ receipt: upload(PDF, "second.pdf", "application/pdf") }),
      ),
    );
    expect(replaced.expense.receipt).toEqual({
      name: "second.pdf",
      type: "application/pdf",
      size: PDF.length,
    });
    const response = await api.member.get(receiptPath);
    expect(response.headers()["content-type"]).toBe("application/pdf");
    expect(Buffer.from(await response.body()).equals(PDF)).toBe(true);

    // removeReceipt drops it.
    const removed = await expectJson(
      await change(
        api.member,
        org,
        expense.id,
        expenseForm({ removeReceipt: "true" }),
      ),
    );
    expect(removed.expense.receipt).toBeNull();
    await expectError(
      await api.member.get(receiptPath),
      404,
      "This expense has no receipt.",
    );
  });

  test("a refused receipt leaves the expense unchanged", async ({ api }) => {
    const expense = await addExpense(api.member, org, {
      receipt: upload(PNG, "first.png", "image/png"),
    });
    await expectError(
      await change(
        api.member,
        org,
        expense.id,
        expenseForm({
          amount: "1",
          receipt: upload(TEXT, "notes.txt", "text/plain"),
        }),
      ),
      415,
      "Upload the receipt as a PDF, JPEG, PNG, WebP or HEIC file.",
    );
    const big = Buffer.alloc(MAX_RECEIPT_BYTES + 1);
    PDF.copy(big);
    await expectError(
      await change(
        api.member,
        org,
        expense.id,
        expenseForm({ receipt: upload(big, "big.pdf", "application/pdf") }),
      ),
      413,
      "Receipts may be at most 10 MB.",
    );
    expect(await findExpense(api, org, expense.id)).toEqual(expense);
  });

  test("checks the fields like a new expense", async ({ api }) => {
    const expense = await addExpense(api.member, org);
    const cases = [
      [{ date: "2026-13-01" }, "Choose a valid date."],
      [{ amount: "0" }, "Enter an amount between 0.01 and 1,000,000."],
      [
        { currency: "JPY" },
        "JPY isn't one of the organization's expense currencies.",
      ],
      [{ comment: " " }, "Describe the expense in up to 500 characters."],
    ] as const;
    for (const [overrides, message] of cases)
      await expectError(
        await change(api.member, org, expense.id, expenseForm(overrides)),
        400,
        message,
      );
    for (const overrides of [
      { date: undefined },
      { amount: "1.999" },
      { currency: "eur" },
      { comment: "x".repeat(501) },
      { removeReceipt: "1" },
    ])
      await expectError(
        await change(api.member, org, expense.id, expenseForm(overrides)),
        422,
      );
    expect(await findExpense(api, org, expense.id)).toEqual(expense);
  });
});

test.describe("expense currencies", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Currency Org");
  });

  test("expenses keep a currency the organization no longer offers", async ({
    api,
  }) => {
    const currencies = (list: string[]) =>
      api.admin.put(org.path("/finance/currencies"), { currencies: list });
    await expectJson(await currencies(["CHF", "EUR", "SEK"]));
    const expense = await addExpense(api.member, org, { currency: "SEK" });
    await expectJson(await currencies(["CHF", "EUR"]));

    const { expense: updated } = await expectJson(
      await change(
        api.member,
        org,
        expense.id,
        expenseForm({ currency: "SEK", amount: "30" }),
      ),
    );
    expect(updated).toMatchObject({ currency: "SEK", amountCents: 3000 });
    await expectError(
      await submit(api.member, org, expenseForm({ currency: "SEK" })),
      400,
      "SEK isn't one of the organization's expense currencies.",
    );
    // Removed default currencies are refused for new expenses too.
    await expectError(
      await submit(api.member, org, expenseForm({ currency: "USD" })),
      400,
      "USD isn't one of the organization's expense currencies.",
    );
    // An edit may still switch to another offered currency, but not to a
    // removed one other than its own.
    await expectError(
      await change(
        api.member,
        org,
        expense.id,
        expenseForm({ currency: "USD" }),
      ),
      400,
      "USD isn't one of the organization's expense currencies.",
    );
  });
});

test.describe("GET /expenses/exchange-rates", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Exchange Rate Org");
  });

  test("returns the reference rates into the organization's currency", async ({
    api,
  }) => {
    for (const client of [api.member, api.admin, api.owner])
      expect(
        await expectJson(
          await client.get(org.path("/expenses/exchange-rates")),
        ),
      ).toEqual({
        exchangeRates: {
          base: "CHF",
          date: "2026-01-02",
          rates: { EUR: 1.25, USD: 1.1 },
        },
      });
  });

  test("follows a new default currency, and is null for unsupported ones", async ({
    api,
  }) => {
    const currencyOrg = await createOrg(api, "Exchange Rate EUR Org");
    const setDefault = async (currency: string) =>
      expectJson(
        await api.admin.put(currencyOrg.path("/finance/currencies"), {
          currency,
        }),
      );
    await setDefault("EUR");
    const { exchangeRates } = await expectJson(
      await api.member.get(currencyOrg.path("/expenses/exchange-rates")),
    );
    expect(exchangeRates).toMatchObject({ base: "EUR", date: "2026-01-02" });
    expect(Object.keys(exchangeRates.rates).sort()).toEqual(["CHF", "USD"]);
    expect(exchangeRates.rates.CHF).toBeCloseTo(0.8);
    expect(exchangeRates.rates.USD).toBeCloseTo(0.88);

    // The rate service has no GBP rates.
    await setDefault("GBP");
    expect(
      await expectJson(
        await api.member.get(currencyOrg.path("/expenses/exchange-rates")),
      ),
    ).toEqual({ exchangeRates: null });
  });
});

test.describe("DELETE /expenses/:expenseId", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Delete Org");
  });

  test("a team member deletes their own pending or rejected expense", async ({
    api,
  }) => {
    for (const status of ["pending", "rejected"]) {
      const expense = await addExpense(api.member, org, {
        receipt: upload(PNG, "r.png", "image/png"),
      });
      if (status === "rejected") await reviewAs(api, org, expense.id, status);
      expect(
        await expectJson(
          await api.member.delete(org.path(`/expenses/${expense.id}`)),
        ),
      ).toEqual({ deleted: true });
      expect(await listIds(api.member, org)).not.toContain(expense.id);
      await expectError(
        await api.member.get(org.path(`/expenses/${expense.id}/receipt`)),
        404,
        "Expense not found.",
      );
    }
  });

  test("an unknown expense is 404", async ({ api }) => {
    await expectError(
      await api.admin.delete(org.path(`/expenses/${uid("expense")}`)),
      404,
      "Expense not found.",
    );
  });

  test("team members can't delete other people's expenses", async ({ api }) => {
    const expense = await addExpense(api.admin, org);
    await expectError(
      await api.member.delete(org.path(`/expenses/${expense.id}`)),
      404,
      "Expense not found.",
    );
    expect(await findExpense(api, org, expense.id)).toBeDefined();
  });

  test("team members can't delete approved or reimbursed expenses", async ({
    api,
  }) => {
    for (const status of ["approved", "reimbursed"]) {
      const expense = await addExpense(api.member, org);
      await reviewAs(api, org, expense.id, "approved");
      if (status === "reimbursed")
        await reviewAs(api, org, expense.id, "reimbursed");
      await expectError(
        await api.member.delete(org.path(`/expenses/${expense.id}`)),
        403,
        "Approved expenses can only be removed by an administrator.",
      );
      expect(await findExpense(api, org, expense.id)).toMatchObject({
        status,
      });
    }
  });

  test("administrators delete any expense", async ({ api }) => {
    for (const client of [api.admin, api.owner]) {
      const expense = await addExpense(api.member, org);
      await reviewAs(api, org, expense.id, "approved");
      await reviewAs(api, org, expense.id, "reimbursed");
      expect(
        await expectJson(
          await client.delete(org.path(`/expenses/${expense.id}`)),
        ),
      ).toEqual({ deleted: true });
      expect(await findExpense(api, org, expense.id)).toBeUndefined();
    }
  });

  test("a deleted expense is gone for good", async ({ api }) => {
    const expense = await addExpense(api.member, org);
    await expectJson(
      await api.member.delete(org.path(`/expenses/${expense.id}`)),
    );
    await expectError(
      await api.member.delete(org.path(`/expenses/${expense.id}`)),
      404,
      "Expense not found.",
    );
  });
});

test.describe("POST /expenses/:expenseId/review", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Review Org");
  });

  const reviewPath = (id: string) => org.path(`/expenses/${id}/review`);

  test("approves, rejects with a reason and marks reimbursed", async ({
    api,
  }) => {
    const expense = await addExpense(api.member, org);
    const approved = await reviewAs(api, org, expense.id, "approved", " OK ");
    expect(approved).toMatchObject({
      status: "approved",
      reviewNote: "OK",
      reviewedBy: org.ids.admin,
    });
    expect(Date.parse(approved.reviewedAt)).not.toBeNaN();

    const { expense: reimbursed } = await expectJson(
      await api.owner.post(reviewPath(expense.id), {
        status: "reimbursed",
        note: "",
      }),
    );
    expect(reimbursed).toMatchObject({
      status: "reimbursed",
      reviewNote: "",
      reviewedBy: org.ids.owner,
    });
    expect(await findExpense(api, org, expense.id)).toEqual(reimbursed);

    const other = await addExpense(api.member, org);
    const rejected = await reviewAs(
      api,
      org,
      other.id,
      "rejected",
      "  Not a business expense  ",
    );
    expect(rejected).toMatchObject({
      status: "rejected",
      reviewNote: "Not a business expense",
      reviewedBy: org.ids.admin,
    });
    expect(await findExpense(api, org, other.id)).toEqual(rejected);
  });

  test("resetting to pending clears the reviewer", async ({ api }) => {
    const expense = await addExpense(api.member, org);
    await reviewAs(api, org, expense.id, "approved");
    const pending = await reviewAs(api, org, expense.id, "pending", "Recheck");
    expect(pending).toMatchObject({
      status: "pending",
      reviewNote: "Recheck",
      reviewedBy: null,
      reviewedAt: null,
    });
  });

  test("reviews follow the expense's order", async ({ api }) => {
    // Allowed: a rejection can be reconsidered, a reimbursement reset, and the
    // current status repeated (to change the rejection reason).
    const reconsidered = await addExpense(api.member, org);
    await reviewAs(api, org, reconsidered.id, "rejected");
    await reviewAs(api, org, reconsidered.id, "rejected", "Still no receipt");
    await reviewAs(api, org, reconsidered.id, "approved");
    await reviewAs(api, org, reconsidered.id, "reimbursed");
    expect(await reviewAs(api, org, reconsidered.id, "pending")).toMatchObject({
      status: "pending",
      reviewedBy: null,
    });

    const refused: [string[], string, string][] = [
      [[], "reimbursed", "Only approved expenses can be marked reimbursed."],
      [
        ["rejected"],
        "reimbursed",
        "Only approved expenses can be marked reimbursed.",
      ],
      [
        ["approved", "reimbursed"],
        "approved",
        "A reimbursed expense can't be marked approved.",
      ],
      [
        ["approved", "reimbursed"],
        "rejected",
        "A reimbursed expense can't be marked rejected.",
      ],
    ];
    for (const [steps, status, message] of refused) {
      const expense = await addExpense(api.member, org);
      for (const step of steps) await reviewAs(api, org, expense.id, step);
      const before = await findExpense(api, org, expense.id);
      await expectError(
        await api.admin.post(reviewPath(expense.id), {
          status,
          note: status === "rejected" ? "Too late" : "",
        }),
        409,
        message,
      );
      expect(await findExpense(api, org, expense.id)).toEqual(before);
    }
  });

  test("a rejection needs a reason", async ({ api }) => {
    const expense = await addExpense(api.member, org);
    for (const note of ["", "   "])
      await expectError(
        await api.admin.post(reviewPath(expense.id), {
          status: "rejected",
          note,
        }),
        400,
        "Say why the expense is rejected.",
      );
    expect((await findExpense(api, org, expense.id)).status).toBe("pending");
  });

  test("only administrators review expenses", async ({ api }) => {
    const expense = await addExpense(api.member, org);
    for (const status of ["approved", "reimbursed", "rejected", "pending"])
      await expectError(
        await api.member.post(reviewPath(expense.id), {
          status,
          note: "Self-approved",
        }),
        403,
        "Only organization administrators may review expenses.",
      );
    expect((await findExpense(api, org, expense.id)).status).toBe("pending");
  });

  test("an unknown expense is 404", async ({ api }) => {
    await expectError(
      await api.admin.post(reviewPath(uid("expense")), {
        status: "approved",
        note: "",
      }),
      404,
      "Expense not found.",
    );
  });

  test("validates the review", async ({ api }) => {
    const expense = await addExpense(api.member, org);
    for (const body of [
      {},
      { status: "approved" },
      { status: "paid", note: "" },
      { status: "APPROVED", note: "" },
      { status: "approved", note: 5 },
      { status: "approved", note: "x".repeat(501) },
    ])
      await expectError(
        await api.admin.post(reviewPath(expense.id), body),
        422,
      );
    expect((await findExpense(api, org, expense.id)).status).toBe("pending");
  });

  test("a review without a status is refused", async ({ api }) => {
    // Regression: `t.UnionEnum` filled a missing status with "pending".
    const expense = await addExpense(api.member, org);
    await reviewAs(api, org, expense.id, "approved");
    await expectError(
      await api.admin.post(reviewPath(expense.id), { note: "" }),
      422,
    );
    expect((await findExpense(api, org, expense.id)).status).toBe("approved");
  });
});

test.describe("GET /expenses/:expenseId/receipt", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Receipt Org");
  });

  const receiptPath = (id: string) => org.path(`/expenses/${id}/receipt`);

  test("streams the stored file to its owner and administrators", async ({
    api,
  }) => {
    const expense = await addExpense(api.member, org, {
      receipt: upload(PDF, "Quittung Zürich.pdf", "application/pdf"),
    });
    for (const client of [api.member, api.admin, api.owner]) {
      const response = await client.get(receiptPath(expense.id));
      expect(response.status()).toBe(200);
      const headers = response.headers();
      expect(headers["content-type"]).toBe("application/pdf");
      expect(headers["content-disposition"]).toBe(
        "inline; filename*=UTF-8''Quittung%20Z%C3%BCrich.pdf",
      );
      expect(headers["cache-control"]).toBe("private, no-store");
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(Buffer.from(await response.body()).equals(PDF)).toBe(true);
    }
  });

  test("an expense without a receipt is 404", async ({ api }) => {
    const expense = await addExpense(api.member, org);
    await expectError(
      await api.member.get(receiptPath(expense.id)),
      404,
      "This expense has no receipt.",
    );
  });

  test("an unknown expense is 404", async ({ api }) => {
    await expectError(
      await api.admin.get(receiptPath(uid("expense"))),
      404,
      "Expense not found.",
    );
  });

  test("team members can't open other people's receipts", async ({ api }) => {
    const expense = await addExpense(api.admin, org, {
      receipt: upload(PNG, "admin.png", "image/png"),
    });
    await expectError(
      await api.member.get(receiptPath(expense.id)),
      404,
      "Expense not found.",
    );
  });
});

test.describe("GET /expenses/report", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Expense Report Org");
  });

  test("downloads CSV, Excel and PDF reports", async ({ api }) => {
    const expense = await addExpense(api.member, org, {
      date: "2030-05-06",
      comment: "=SUM(A1:A9)",
      receipt: upload(PNG, "lunch.png", "image/png"),
    });
    const reviewed = await reviewAs(api, org, expense.id, "approved", "Fine");

    const csv = await report(api.admin, org, { format: "csv" });
    expectDownload(csv, "text/csv; charset=utf-8", "expenses-all.csv");
    expect((await csv.text()).startsWith("﻿")).toBe(true);
    const rows = await csvRows(csv);
    expect(rows[0]).toEqual([
      "Date",
      "Member",
      "Description",
      "Amount",
      "Currency",
      "Status",
      "Receipt",
      "Reviewed by",
      "Reviewed at",
      "Review note",
      "Member ID",
      "Expense ID",
    ]);
    expect(rows).toContainEqual([
      "2030-05-06",
      "member@example.com",
      // Formulas are neutralized.
      "'=SUM(A1:A9)",
      "12.50",
      "CHF",
      "approved",
      "lunch.png",
      "manager@example.com",
      reviewed.reviewedAt,
      "Fine",
      org.ids.member,
      expense.id,
    ]);

    const xlsx = await report(api.admin, org, { format: "xlsx" });
    expectDownload(
      xlsx,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "expenses-all.xlsx",
    );
    expect((await xlsx.body()).subarray(0, 2).toString()).toBe("PK");

    const pdf = await report(api.member, org, { format: "pdf" });
    expectDownload(pdf, "application/pdf", "expenses-all.pdf");
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  });

  test("filters by period, status and member", async ({ api }) => {
    const add = (client: Client, date: string, memberId?: string) =>
      addExpense(client, org, { date, ...(memberId ? { memberId } : {}) });
    const early = await add(api.member, "2031-01-01");
    const late = await add(api.member, "2031-12-31");
    const outside = await add(api.member, "2032-01-01");
    const admins = await add(api.admin, "2031-06-15");
    const owners = await add(api.admin, "2031-06-16", org.ids.owner);
    await reviewAs(api, org, late.id, "approved");
    await reviewAs(api, org, admins.id, "approved");

    const period = { format: "csv", from: "2031-01-01", to: "2031-12-31" };
    const all = await report(api.admin, org, period);
    expectDownload(
      all,
      "text/csv; charset=utf-8",
      "expenses-2031-01-01-to-2031-12-31.csv",
    );
    // Oldest first.
    expect(await csvIds(all)).toEqual([
      early.id,
      admins.id,
      owners.id,
      late.id,
    ]);

    const approved = await report(api.admin, org, {
      ...period,
      status: "approved",
    });
    expectDownload(
      approved,
      "text/csv; charset=utf-8",
      "expenses-2031-01-01-to-2031-12-31-approved.csv",
    );
    expect(await csvIds(approved)).toEqual([admins.id, late.id]);

    const members = await report(api.admin, org, {
      ...period,
      memberId: org.ids.member,
    });
    expect(await csvIds(members)).toEqual([early.id, late.id]);

    const from = await report(api.owner, org, {
      format: "csv",
      from: "2031-12-31",
      memberId: org.ids.member,
    });
    expectDownload(
      from,
      "text/csv; charset=utf-8",
      "expenses-2031-12-31-to-today.csv",
    );
    expect(await csvIds(from)).toEqual([late.id, outside.id]);

    const to = await report(api.admin, org, {
      format: "csv",
      to: "2031-01-01",
      status: "pending",
    });
    expectDownload(
      to,
      "text/csv; charset=utf-8",
      "expenses-start-to-2031-01-01-pending.csv",
    );
    expect(await csvIds(to)).toContain(early.id);
    expect(await csvIds(to)).not.toContain(late.id);

    // A period without expenses is just the header.
    const empty = await report(api.admin, org, {
      format: "csv",
      from: "1990-01-01",
      to: "1990-12-31",
    });
    expect(await csvIds(empty)).toEqual([]);
  });

  test("team members only get their own expenses", async ({ api }) => {
    const own = await addExpense(api.member, org, { date: "2033-02-02" });
    const other = await addExpense(api.admin, org, { date: "2033-02-02" });
    const period = { format: "csv", from: "2033-01-01", to: "2033-12-31" };
    expect(await csvIds(await report(api.member, org, period))).toEqual([
      own.id,
    ]);
    expect(
      await csvIds(
        await report(api.member, org, { ...period, memberId: org.ids.member }),
      ),
    ).toEqual([own.id]);
    expect(await csvIds(await report(api.admin, org, period))).toEqual([
      own.id,
      other.id,
    ]);
    for (const format of ["xlsx", "pdf"])
      expect((await report(api.member, org, { format })).status()).toBe(200);
  });

  test("team members may not ask for someone else's report", async ({
    api,
  }) => {
    await expectError(
      await report(api.member, org, {
        format: "csv",
        memberId: org.ids.admin,
      }),
      403,
      "Team members may only see their own expenses.",
    );
  });

  test("payment and accounting files are for administrators", async ({
    api,
  }) => {
    for (const format of ["pain001", "datev", "xbrl-gl", "journal"])
      await expectError(
        await report(api.member, org, { format }),
        403,
        "Only organization administrators may export payment and accounting files.",
      );
  });

  test("an unknown member is 404", async ({ api }) => {
    await expectError(
      await report(api.admin, org, { format: "csv", memberId: uid("nobody") }),
      404,
      "Team member not found.",
    );
  });

  test("rejects impossible dates and an inverted period", async ({ api }) => {
    for (const params of [
      { from: "2026-02-30" },
      { to: "2026-13-01" },
      { executionDate: "2026-00-10" },
    ])
      await expectError(
        await report(api.admin, org, { format: "csv", ...params }),
        400,
        "Choose a valid date.",
      );
    await expectError(
      await report(api.admin, org, {
        format: "csv",
        from: "2026-02-01",
        to: "2026-01-31",
      }),
      400,
      "The start date must not be after the end date.",
    );
  });

  test("validates the query", async ({ api }) => {
    for (const params of [
      { format: "docx" },
      { format: "CSV" },
      { format: "csv", status: "paid" },
      { format: "csv", from: "20260101" },
      { format: "csv", to: "2026-1-31" },
      { format: "csv", executionDate: "tomorrow" },
      { format: "csv", memberId: "x".repeat(121) },
    ])
      await expectError(await report(api.admin, org, params), 422);
  });

  test("the format is required", async ({ api }) => {
    // Regression: `t.UnionEnum` filled a missing format with "xlsx".
    await expectError(await report(api.admin, org, {}), 422);
  });
});

test.describe("GET /expenses/report: payment file (pain001)", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Payment File Org");
  });

  const pain = (params: Record<string, string> = {}) => ({
    format: "pain001",
    ...params,
  });

  test("needs the organization's IBAN", async ({ api }) => {
    await saveFinance(api, org);
    await expectError(
      await report(api.admin, org, pain()),
      400,
      "Add the organization's IBAN under Settings → Finance first.",
    );
  });

  test("needs a BIC for an account outside Switzerland", async ({ api }) => {
    await saveFinance(api, org, { iban: GERMAN_IBAN });
    await expectError(
      await report(api.admin, org, pain()),
      400,
      "Add the BIC of the organization's bank under Settings → Finance: it is needed for accounts outside Switzerland and Liechtenstein.",
    );
  });

  test("needs approved expenses", async ({ api }) => {
    await saveFinance(api, org, { iban: SWISS_IBAN });
    const payee = await addPayee(api, org, { iban: SWISS_IBAN });
    // Reimbursed expenses are already paid.
    for (const status of ["pending", "rejected", "reimbursed"])
      await expenseIn(api, org, status, {
        memberId: payee.id,
        date: "2040-01-10",
      });
    await expectError(
      await report(
        api.admin,
        org,
        pain({ from: "2040-01-01", to: "2040-12-31" }),
      ),
      400,
      "There are no approved expenses to pay in this period.",
    );
  });

  test("needs every payee's bank details", async ({ api }) => {
    await saveFinance(api, org, { iban: SWISS_IBAN });
    const payee = await addPayee(api, org);
    await expenseIn(api, org, "approved", {
      memberId: payee.id,
      date: "2041-01-10",
    });
    await expectError(
      await report(
        api.admin,
        org,
        pain({ from: "2041-01-01", to: "2041-12-31" }),
      ),
      400,
      `Add bank details for ${payee.name} on their member page first.`,
    );
  });

  test("needs the payee's BIC for transfers abroad", async ({ api }) => {
    await saveFinance(api, org, { iban: SWISS_IBAN });
    const payee = await addPayee(api, org, { iban: GERMAN_IBAN });
    await expenseIn(api, org, "approved", {
      memberId: payee.id,
      date: "2042-01-10",
      currency: "USD",
    });
    await expectError(
      await report(
        api.admin,
        org,
        pain({ from: "2042-01-01", to: "2042-12-31" }),
      ),
      400,
      `Add the BIC of the bank of ${payee.name}: it is needed for transfers abroad in this currency.`,
    );
  });

  test("creates one transfer per person and currency", async ({ api }) => {
    await saveFinance(api, org, { iban: SWISS_IBAN });
    const swiss = await addPayee(api, org, { iban: SWISS_IBAN });
    const german = await addPayee(api, org, { iban: GERMAN_IBAN });
    const period = { from: "2043-01-01", to: "2043-12-31" };
    for (const amount of ["10.00", "2.50"])
      await expenseIn(api, org, "approved", {
        memberId: swiss.id,
        date: "2043-03-01",
        amount,
      });
    await expenseIn(api, org, "approved", {
      memberId: german.id,
      date: "2043-03-02",
      amount: "40",
      currency: "EUR",
    });
    // Not part of the payment.
    await expenseIn(api, org, "reimbursed", {
      memberId: swiss.id,
      date: "2043-03-03",
      amount: "77.77",
    });

    const response = await report(
      api.admin,
      org,
      pain({ ...period, executionDate: "2043-12-24" }),
    );
    expectDownload(
      response,
      "application/xml; charset=utf-8",
      /^attachment; filename="pain001-EXP-\d{14}-[0-9A-F]{4}\.xml"$/,
    );
    const xml = await response.text();
    expect(xml).toContain("urn:iso:std:iso:20022:tech:xsd:pain.001.001.09");
    expect(xml).toContain("<NbOfTxs>2</NbOfTxs>");
    expect(xml).toContain("<CtrlSum>52.50</CtrlSum>");
    expect(xml).toContain('<InstdAmt Ccy="CHF">12.50</InstdAmt>');
    expect(xml).toContain('<InstdAmt Ccy="EUR">40.00</InstdAmt>');
    expect(xml).toContain("<ReqdExctnDt><Dt>2043-12-24</Dt></ReqdExctnDt>");
    expect(xml).toContain(`<IBAN>${SWISS_IBAN}</IBAN>`);
    expect(xml).toContain(`<IBAN>${GERMAN_IBAN}</IBAN>`);
    expect(xml).toContain("<SvcLvl><Cd>SEPA</Cd></SvcLvl>");
    // Without a BIC the debtor bank is the Swiss clearing number.
    expect(xml).toContain("<MmbId>00762</MmbId>");
    expect(xml).not.toContain("77.77");

    // The execution date defaults to today.
    const today = await report(api.owner, org, pain(period));
    const todayDate = new Date().toISOString().slice(0, 10);
    expect(await today.text()).toContain(
      `<ReqdExctnDt><Dt>${todayDate}</Dt></ReqdExctnDt>`,
    );

    // The payment file changes no expense.
    const csv = await report(api.admin, org, {
      format: "csv",
      ...period,
      status: "approved",
    });
    expect(await csvIds(csv)).toHaveLength(3);
  });

  test("uses the organization's BIC when it has one", async ({ api }) => {
    await saveFinance(api, org, { iban: GERMAN_IBAN, bic: "COBADEFFXXX" });
    const payee = await addPayee(api, org, {
      iban: GERMAN_IBAN,
      bic: "COBADEFFXXX",
    });
    await expenseIn(api, org, "approved", {
      memberId: payee.id,
      date: "2044-01-10",
      currency: "USD",
    });
    const response = await report(
      api.admin,
      org,
      pain({ from: "2044-01-01", to: "2044-12-31" }),
    );
    expect(response.status()).toBe(200);
    const xml = await response.text();
    expect(xml).toContain("<DbtrAgt><FinInstnId><BICFI>COBADEFFXXX</BICFI>");
    expect(xml).toContain("<CdtrAgt><FinInstnId><BICFI>COBADEFFXXX</BICFI>");
  });
});

test.describe("GET /expenses/report: DATEV", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "DATEV Org");
  });

  const datevSettings = {
    datevConsultant: 1001,
    datevClient: 1,
    expenseAccount: "4660",
    payableAccount: "1755",
  };
  const datev = (year: number) => ({
    format: "datev",
    from: `${year}-01-01`,
    to: `${year}-12-31`,
  });

  test("needs the consultant and client numbers", async ({ api }) => {
    await saveFinance(api, org, {
      expenseAccount: "4660",
      payableAccount: "1755",
    });
    await expectError(
      await report(api.admin, org, { format: "datev" }),
      400,
      "Enter the DATEV consultant and client numbers under Settings → Finance first.",
    );
  });

  test("needs both ledger accounts", async ({ api }) => {
    await saveFinance(api, org, {
      ...datevSettings,
      payableAccount: null,
    });
    await expectError(
      await report(api.admin, org, { format: "datev" }),
      400,
      "Set the expense and payable accounts under Settings → Finance first.",
    );
  });

  test("needs numeric accounts", async ({ api }) => {
    await saveFinance(api, org, { ...datevSettings, expenseAccount: "EXP-1" });
    await expectError(
      await report(api.admin, org, { format: "datev" }),
      400,
      "DATEV needs a numeric expense account of up to 9 digits; change it under Settings → Finance.",
    );
    await saveFinance(api, org, {
      ...datevSettings,
      payableAccount: "1234567890",
    });
    await expectError(
      await report(api.admin, org, { format: "datev" }),
      400,
      "DATEV needs a numeric payable account of up to 9 digits; change it under Settings → Finance.",
    );
  });

  test("needs accounts that match the account number length", async ({
    api,
  }) => {
    for (const [accounts, message] of [
      [
        { expenseAccount: "466", payableAccount: "1755" },
        "The expense account needs 4 digits for DATEV, matching the account number length; change it under Settings → Finance.",
      ],
      [
        { expenseAccount: "46600", payableAccount: "1755" },
        "The expense account needs 4 digits for DATEV, matching the account number length; change it under Settings → Finance.",
      ],
      [
        { expenseAccount: "4660", payableAccount: "175" },
        "The payable account needs 4 or 5 digits for DATEV, matching the account number length; change it under Settings → Finance.",
      ],
      [
        { expenseAccount: "4660", payableAccount: "700000" },
        "The payable account needs 4 or 5 digits for DATEV, matching the account number length; change it under Settings → Finance.",
      ],
    ] as const) {
      await saveFinance(api, org, { ...datevSettings, ...accounts });
      await expectError(
        await report(api.admin, org, { format: "datev" }),
        400,
        message,
      );
    }
    // A creditor (personal) account as the payable account has one digit more.
    await saveFinance(api, org, {
      ...datevSettings,
      accountLength: 6,
      expenseAccount: "466000",
      payableAccount: "7000001",
    });
    await expenseIn(api, org, "approved", { date: "2051-03-03" });
    const batch = await report(api.admin, org, datev(2051));
    expect(batch.status()).toBe(200);
    expect((await batch.body()).toString("latin1")).toContain(
      ";466000;7000001;",
    );
  });

  test("needs approved expenses", async ({ api }) => {
    await saveFinance(api, org, datevSettings);
    for (const status of ["pending", "rejected"])
      await expenseIn(api, org, status, { date: "2050-02-02" });
    await expectError(
      await report(api.admin, org, datev(2050)),
      400,
      "There are no approved expenses in this period.",
    );
  });

  test("holds one currency", async ({ api }) => {
    await saveFinance(api, org, datevSettings);
    await expenseIn(api, org, "approved", { date: "2051-02-02" });
    await expenseIn(api, org, "reimbursed", {
      date: "2051-03-03",
      currency: "EUR",
    });
    await expectError(
      await report(api.admin, org, datev(2051)),
      400,
      "A DATEV batch holds one currency, but these expenses are in CHF, EUR. Export each currency separately or convert them first.",
    );
  });

  test("covers one fiscal year", async ({ api }) => {
    await saveFinance(api, org, { ...datevSettings, fiscalYearStartMonth: 7 });
    await expenseIn(api, org, "approved", { date: "2052-03-03" });
    await expectError(
      await report(api.admin, org, datev(2052)),
      400,
      "A DATEV batch covers one fiscal year (2051-07-01 to 2052-06-30); shorten the period.",
    );
  });

  test("exports approved and reimbursed expenses as a posting batch", async ({
    api,
  }) => {
    await saveFinance(api, org, datevSettings);
    await expenseIn(api, org, "approved", {
      date: "2053-04-05",
      amount: "12,50",
    });
    await expenseIn(api, org, "reimbursed", {
      date: "2053-06-07",
      amount: "30",
    });
    await expenseIn(api, org, "pending", { date: "2053-05-05", amount: "99" });
    const response = await report(api.admin, org, datev(2053));
    expectDownload(
      response,
      "text/csv; charset=windows-1252",
      "EXTF_Buchungsstapel_2053-01-01_2053-12-31.csv",
    );
    const text = (await response.body()).toString("latin1");
    const lines = text.trim().split("\r\n");
    expect(lines[0]).toMatch(/^"EXTF";700;21;"Buchungsstapel";13;/);
    expect(lines[0]).toContain(";1001;1;20530101;4;20530101;20531231;");
    expect(lines).toHaveLength(4);
    expect(lines[2]).toMatch(/^12,50;"S";"CHF";;;;4660;1755;;0504;/);
    expect(lines[3]).toMatch(/^30,00;"S";"CHF";;;;4660;1755;;0706;/);

    // Without a period the file covers the expense dates.
    await expenseIn(api, org, "approved", {
      date: "2054-02-03",
      memberId: org.ids.member,
    });
    const own = await report(api.admin, org, {
      format: "datev",
      from: "2054-01-01",
      memberId: org.ids.member,
    });
    expectDownload(
      own,
      "text/csv; charset=windows-1252",
      "EXTF_Buchungsstapel_2054-01-01_2054-02-03.csv",
    );
  });
});

test.describe("GET /expenses/report: journal and XBRL GL", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Journal Org");
  });

  const accounts = { expenseAccount: "6500", payableAccount: "2030" };

  test("need both ledger accounts", async ({ api }) => {
    await saveFinance(api, org, { expenseAccount: "6500" });
    for (const format of ["journal", "xbrl-gl"])
      await expectError(
        await report(api.admin, org, { format }),
        400,
        "Set the expense and payable accounts under Settings → Finance first.",
      );
  });

  test("need approved expenses", async ({ api }) => {
    await saveFinance(api, org, accounts);
    await expenseIn(api, org, "pending", { date: "2060-01-01" });
    for (const format of ["journal", "xbrl-gl"])
      await expectError(
        await report(api.admin, org, {
          format,
          from: "2060-01-01",
          to: "2060-12-31",
        }),
        400,
        "There are no approved expenses in this period.",
      );
  });

  test("export approved and reimbursed expenses", async ({ api }) => {
    await saveFinance(api, org, accounts);
    const approved = await expenseIn(api, org, "approved", {
      date: "2061-01-02",
      amount: "12.50",
    });
    const reimbursed = await expenseIn(api, org, "reimbursed", {
      date: "2061-01-03",
      amount: "8",
      currency: "EUR",
    });
    const pending = await expenseIn(api, org, "pending", {
      date: "2061-01-04",
    });
    const period = { from: "2061-01-01", to: "2061-12-31" };

    const journal = await report(api.admin, org, {
      format: "journal",
      ...period,
    });
    expectDownload(
      journal,
      "text/csv; charset=utf-8",
      "expenses-2061-01-01-to-2061-12-31.journal.csv",
    );
    const rows = await csvRows(journal);
    expect(rows[0]).toEqual([
      "Date",
      "Document",
      "Description",
      "Debit account",
      "Credit account",
      "Amount",
      "Currency",
      "Member",
      "Member ID",
      "Expense ID",
    ]);
    expect(
      rows.slice(1).map((row) => [row[3], row[4], row[5], row[6], row[9]]),
    ).toEqual([
      ["6500", "2030", "12.50", "CHF", approved.id],
      ["6500", "2030", "8.00", "EUR", reimbursed.id],
    ]);

    const xbrl = await report(api.owner, org, { format: "xbrl-gl", ...period });
    expectDownload(
      xbrl,
      "application/xml; charset=utf-8",
      "expenses-2061-01-01-to-2061-12-31.xbrl",
    );
    const xml = await xbrl.text();
    expect(xml).toContain("<xbrli:xbrl");
    expect(xml).toContain(`>${org.slug}</xbrli:identifier>`);
    expect(xml).toContain("iso4217:CHF");
    expect(xml).toContain("iso4217:EUR");
    expect(xml).toContain(">12.50</gl-cor:amount>");
    expect(xml).toContain(">8.00</gl-cor:amount>");
    expect(xml).not.toContain(pending.id.replace(/^expense-/, ""));
  });
});
