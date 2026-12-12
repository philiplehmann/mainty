import {
  type Clients,
  createOrg,
  expect,
  expectError,
  expectJson,
  newMember,
  present,
  type TestOrg,
  test,
  uid,
} from "./fixtures";

/** Valid IBANs (checksums verified) and a Swiss QR-IBAN (IID 31999). */
const IBAN = {
  ch: "CH9300762011623852957",
  chMasked: "CH93 …2957",
  de: "DE89370400440532013000",
  deMasked: "DE89 …3000",
  gb: "GB29NWBK60161331926819",
  qr: "CH4431999123000889012",
};

/** A complete, valid body for `PUT /finance`. */
function financeSettings(overrides: Record<string, unknown> = {}) {
  return {
    iban: IBAN.ch,
    bic: "UBSWCHZH80A",
    expenseAccount: "6500",
    payableAccount: "2000",
    datevConsultant: 1001,
    datevClient: 1,
    fiscalYearStartMonth: 1,
    accountLength: 4,
    ...overrides,
  };
}

/** A complete, valid body for `PUT /members/:memberId/payment-details`. */
function paymentDetails(overrides: Record<string, unknown> = {}) {
  return {
    iban: IBAN.de,
    bic: "COBADEFFXXX",
    street: "Hauptstrasse 1",
    postalCode: "8000",
    town: "Zürich",
    country: "CH",
    ...overrides,
  };
}

/** The organization's newest audit events matching `params`. */
async function auditEvents(
  api: Clients,
  org: TestOrg,
  params: Record<string, string | number> = {},
) {
  const { events } = await expectJson(
    await api.owner.get(org.path("/audit"), params),
  );
  return events as {
    id: number;
    action: string;
    entityType: string;
    entityId: string;
    summary: string;
    changes: Record<string, unknown> | null;
  }[];
}

/** The newest audit event ID, to find events recorded after it. */
async function lastAuditId(api: Clients, org: TestOrg) {
  const [event] = await auditEvents(api, org, { limit: 1 });
  return event?.id ?? 0;
}

async function auditSince(api: Clients, org: TestOrg, id: number) {
  return (await auditEvents(api, org, { limit: 200 })).filter(
    (event) => event.id > id,
  );
}

const paymentPath = (org: TestOrg, memberId: string) =>
  org.path(`/members/${memberId}/payment-details`);

test.describe("finance settings", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Finance Org");
  });

  test.describe("access", () => {
    test("every route needs a session", async ({ api }) => {
      const { anonymous } = api;
      for (const response of [
        await anonymous.get(org.path("/finance")),
        await anonymous.put(org.path("/finance"), financeSettings()),
        await anonymous.put(org.path("/finance/currencies"), {
          currency: "EUR",
        }),
        await anonymous.get(paymentPath(org, org.ids.member)),
        await anonymous.put(paymentPath(org, org.ids.member), paymentDetails()),
        await anonymous.delete(paymentPath(org, org.ids.member)),
      ])
        await expectError(response, 401, "Sign in to use the planner.");
    });

    test("non-members get 404", async ({ api }) => {
      const { outsider } = api;
      for (const response of [
        await outsider.get(org.path("/finance")),
        await outsider.put(org.path("/finance"), financeSettings()),
        await outsider.put(org.path("/finance/currencies"), {
          currency: "EUR",
        }),
        await outsider.get(paymentPath(org, org.ids.member)),
        await outsider.put(paymentPath(org, org.ids.member), paymentDetails()),
        await outsider.delete(paymentPath(org, org.ids.member)),
      ])
        await expectError(response, 404, "Organization not found.");
    });

    test("an unknown organization is 404", async ({ api }) => {
      await expectError(
        await api.owner.get("/api/orgs/no-such-org/finance"),
        404,
        "Organization not found.",
      );
    });

    test("team members may not read or change the finance settings", async ({
      api,
    }) => {
      await expectError(
        await api.member.get(org.path("/finance")),
        403,
        "Only organization administrators may see the bank and bookkeeping settings.",
      );
      await expectError(
        await api.member.put(org.path("/finance"), financeSettings()),
        403,
        "Only organization administrators may change the bank and bookkeeping settings.",
      );
      await expectError(
        await api.member.put(org.path("/finance/currencies"), {
          currency: "EUR",
        }),
        403,
        "Only organization administrators may change the expense currencies.",
      );
    });

    test("access is checked before the body", async ({ api }) => {
      // A body that breaks the schema still gets the 403, not a 422.
      await expectError(
        await api.member.put(org.path("/finance"), { iban: 42 }),
        403,
        "Only organization administrators may change the bank and bookkeeping settings.",
      );
      await expectError(
        await api.member.put(paymentPath(org, org.ids.owner), {}),
        403,
        "Team members may only see and change their own bank details.",
      );
      await expectError(
        await api.anonymous.put(org.path("/finance"), {}),
        401,
        "Sign in to use the planner.",
      );
      await expectError(
        await api.outsider.put(org.path("/finance"), {}),
        404,
        "Organization not found.",
      );
    });
  });

  test.describe("GET /finance", () => {
    test("a fresh organization has the defaults", async ({ api }) => {
      const fresh = await createOrg(api, "Fresh Finance Org");
      for (const client of [api.owner, api.admin])
        expect(
          await expectJson(await client.get(fresh.path("/finance"))),
        ).toEqual({
          settings: {
            iban: null,
            bic: null,
            expenseAccount: null,
            payableAccount: null,
            datevConsultant: null,
            datevClient: null,
            fiscalYearStartMonth: 1,
            accountLength: 4,
          },
        });
    });

    test("leaves out the expense currencies", async ({ api }) => {
      await expectJson(
        await api.owner.put(org.path("/finance/currencies"), {
          currencies: ["CHF", "EUR", "JPY"],
        }),
      );
      const { settings } = await expectJson(
        await api.admin.get(org.path("/finance")),
      );
      expect(settings).not.toHaveProperty("currency");
      expect(settings).not.toHaveProperty("currencies");
      expect(settings).not.toHaveProperty("organizationId");
      expect(settings).not.toHaveProperty("updatedAt");
    });
  });

  test.describe("PUT /finance", () => {
    test("saves the settings, returns and persists them", async ({ api }) => {
      const body = financeSettings({
        iban: IBAN.gb,
        bic: "NWBKGB2L",
        expenseAccount: "4900.1",
        payableAccount: "AP-1",
        datevConsultant: 9_999_999,
        datevClient: 99_999,
        fiscalYearStartMonth: 12,
        accountLength: 8,
      });
      expect(
        await expectJson(await api.admin.put(org.path("/finance"), body)),
      ).toEqual({ settings: body });
      expect(
        await expectJson(await api.owner.get(org.path("/finance"))),
      ).toEqual({ settings: body });
    });

    test("normalizes the IBAN, BIC and accounts", async ({ api }) => {
      const { settings } = await expectJson(
        await api.owner.put(
          org.path("/finance"),
          financeSettings({
            iban: " ch93 0076-2011 6238 5295 7 ",
            bic: "ubswchzh80a",
            expenseAccount: "  6500  ",
            payableAccount: "   ",
          }),
        ),
      );
      expect(settings).toMatchObject({
        iban: IBAN.ch,
        bic: "UBSWCHZH80A",
        expenseAccount: "6500",
        payableAccount: null,
      });
      const saved = await expectJson(await api.owner.get(org.path("/finance")));
      expect(saved.settings).toEqual(settings);
    });

    test("empty text and nulls clear the settings", async ({ api }) => {
      await expectJson(
        await api.owner.put(org.path("/finance"), financeSettings()),
      );
      const cleared = {
        iban: null,
        bic: null,
        expenseAccount: null,
        payableAccount: null,
        datevConsultant: null,
        datevClient: null,
        fiscalYearStartMonth: 1,
        accountLength: 4,
      };
      expect(
        await expectJson(
          await api.owner.put(org.path("/finance"), {
            ...cleared,
            iban: "",
            bic: " ",
            expenseAccount: "",
          }),
        ),
      ).toEqual({ settings: cleared });
      expect(
        await expectJson(await api.owner.get(org.path("/finance"))),
      ).toEqual({ settings: cleared });
    });

    test("account numbers are not checked against the account length", async ({
      api,
    }) => {
      // Only the characters are checked; DATEV's account length is passed on.
      const { settings } = await expectJson(
        await api.owner.put(
          org.path("/finance"),
          financeSettings({
            expenseAccount: "12345678901234567890",
            accountLength: 4,
          }),
        ),
      );
      expect(settings).toMatchObject({
        expenseAccount: "12345678901234567890",
        accountLength: 4,
      });
    });

    test("leaves the expense currencies as they are", async ({ api }) => {
      const other = await createOrg(api, "Finance Currency Org");
      await expectJson(
        await api.owner.put(other.path("/finance/currencies"), {
          currency: "EUR",
          currencies: ["EUR", "USD"],
        }),
      );
      await expectJson(
        await api.owner.put(other.path("/finance"), financeSettings()),
      );
      const { viewer } = await expectJson(
        await api.owner.get(other.path("/state")),
      );
      expect(viewer).toMatchObject({
        organizationCurrency: "EUR",
        organizationCurrencies: ["EUR", "USD"],
      });
    });

    test("refuses invalid IBANs", async ({ api }) => {
      for (const iban of [
        "CH9300762011623852958", // wrong checksum
        "CH930076201162385295", // too short for CH
        "DE893704004405320130001", // too long for DE
        "not an iban",
        "1234567890123456",
      ])
        await expectError(
          await api.owner.put(org.path("/finance"), financeSettings({ iban })),
          400,
          "Enter a valid IBAN for the organization's account.",
        );
    });

    test("refuses a QR-IBAN", async ({ api }) => {
      await expectError(
        await api.owner.put(
          org.path("/finance"),
          financeSettings({ iban: IBAN.qr }),
        ),
        400,
        "A QR-IBAN only takes QR-bill payments; enter the ordinary IBAN of the account.",
      );
    });

    test("refuses invalid BICs", async ({ api }) => {
      for (const bic of [
        "UBSWCH",
        "UBSWCHZH8",
        "UBSW1HZH",
        "UBS-CHZH",
        "1BSWCHZH",
      ])
        await expectError(
          await api.owner.put(org.path("/finance"), financeSettings({ bic })),
          400,
          "Enter a valid BIC with 8 or 11 characters.",
        );
    });

    test("refuses accounts with other characters", async ({ api }) => {
      for (const [field, label] of [
        ["expenseAccount", "expense account"],
        ["payableAccount", "payable account"],
      ] as const)
        for (const value of ["65 00", "6500/1", "Konto_1", "ä"])
          await expectError(
            await api.owner.put(
              org.path("/finance"),
              financeSettings({ [field]: value }),
            ),
            400,
            `The ${label} may contain letters, digits, "." and "-" only.`,
          );
    });

    test("a refused save changes nothing", async ({ api }) => {
      const body = financeSettings({ expenseAccount: "7000" });
      await expectJson(await api.owner.put(org.path("/finance"), body));
      await expectError(
        await api.owner.put(
          org.path("/finance"),
          financeSettings({ expenseAccount: "8000", bic: "nope" }),
        ),
        400,
      );
      expect(
        await expectJson(await api.owner.get(org.path("/finance"))),
      ).toEqual({ settings: body });
    });

    test("rejects bodies that break the schema", async ({ api }) => {
      const { accountLength: _, ...withoutLength } = financeSettings();
      const { iban: __, ...withoutIban } = financeSettings();
      for (const body of [
        {},
        withoutLength,
        withoutIban,
        financeSettings({ iban: 12 }),
        financeSettings({ iban: "C".repeat(43) }),
        financeSettings({ bic: "A".repeat(12) }),
        financeSettings({ expenseAccount: "1".repeat(21) }),
        financeSettings({ payableAccount: "1".repeat(21) }),
        financeSettings({ datevConsultant: 1000 }),
        financeSettings({ datevConsultant: 10_000_000 }),
        financeSettings({ datevConsultant: 1001.5 }),
        financeSettings({ datevClient: 0 }),
        financeSettings({ datevClient: 100_000 }),
        financeSettings({ datevClient: "twelve" }),
        financeSettings({ fiscalYearStartMonth: 0 }),
        financeSettings({ fiscalYearStartMonth: 13 }),
        financeSettings({ fiscalYearStartMonth: null }),
        financeSettings({ accountLength: 3 }),
        financeSettings({ accountLength: 9 }),
        financeSettings({ accountLength: 4.5 }),
      ])
        await expectError(await api.owner.put(org.path("/finance"), body), 422);
    });

    test("records changed fields in the audit log with the IBAN masked", async ({
      api,
    }) => {
      const other = await createOrg(api, "Finance Audit Org");
      await expectJson(
        await api.owner.put(
          other.path("/finance"),
          financeSettings({ iban: IBAN.ch }),
        ),
      );
      const since = await lastAuditId(api, other);
      await expectJson(
        await api.owner.put(
          other.path("/finance"),
          financeSettings({ iban: IBAN.de, accountLength: 6 }),
        ),
      );
      const events = await auditSince(api, other, since);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        action: "finance.updated",
        entityType: "organization",
        entityId: other.id,
        summary: "Changed the bank account and bookkeeping settings",
        changes: {
          iban: { from: IBAN.chMasked, to: IBAN.deMasked },
          accountLength: { from: 4, to: 6 },
        },
      });
      expect(Object.keys(events[0]?.changes ?? {}).sort()).toEqual([
        "accountLength",
        "iban",
      ]);
      expect(JSON.stringify(events[0])).not.toContain(IBAN.de);

      // Saving the same settings again records nothing.
      const unchanged = await lastAuditId(api, other);
      await expectJson(
        await api.owner.put(
          other.path("/finance"),
          financeSettings({ iban: IBAN.de, accountLength: 6 }),
        ),
      );
      expect(await auditSince(api, other, unchanged)).toEqual([]);
    });
  });

  test.describe("PUT /finance/currencies", () => {
    /** The currency settings every member's session carries. */
    async function viewerCurrencies(api: Clients, target: TestOrg) {
      const { viewer } = await expectJson(
        await api.member.get(target.path("/state")),
      );
      return {
        currency: viewer.organizationCurrency,
        currencies: viewer.organizationCurrencies,
      };
    }

    test("a fresh organization offers the default currencies", async ({
      api,
    }) => {
      const fresh = await createOrg(api, "Fresh Currency Org");
      expect(await viewerCurrencies(api, fresh)).toEqual({
        currency: "CHF",
        currencies: ["CHF", "EUR", "USD", "GBP"],
      });
    });

    test("a new default is added to the list", async ({ api }) => {
      const target = await createOrg(api, "Currency Default Org");
      const expected = {
        currency: "JPY",
        currencies: ["CHF", "EUR", "USD", "GBP", "JPY"],
      };
      expect(
        await expectJson(
          await api.admin.put(target.path("/finance/currencies"), {
            currency: "JPY",
          }),
        ),
      ).toEqual(expected);
      expect(await viewerCurrencies(api, target)).toEqual(expected);
    });

    test("a default already in the list keeps the order", async ({ api }) => {
      const target = await createOrg(api, "Currency Switch Org");
      const expected = {
        currency: "USD",
        currencies: ["CHF", "EUR", "USD", "GBP"],
      };
      expect(
        await expectJson(
          await api.owner.put(target.path("/finance/currencies"), {
            currency: "USD",
          }),
        ),
      ).toEqual(expected);
      expect(await viewerCurrencies(api, target)).toEqual(expected);
    });

    test("only the list replaces the offered currencies", async ({ api }) => {
      const target = await createOrg(api, "Currency List Org");
      const expected = { currency: "CHF", currencies: ["SEK", "CHF", "NOK"] };
      expect(
        await expectJson(
          await api.owner.put(target.path("/finance/currencies"), {
            currencies: ["SEK", "CHF", "NOK"],
          }),
        ),
      ).toEqual(expected);
      expect(await viewerCurrencies(api, target)).toEqual(expected);
    });

    test("both together change the default and the list", async ({ api }) => {
      const target = await createOrg(api, "Currency Both Org");
      const expected = { currency: "EUR", currencies: ["EUR", "PLN"] };
      expect(
        await expectJson(
          await api.owner.put(target.path("/finance/currencies"), {
            currency: "EUR",
            currencies: ["EUR", "PLN"],
          }),
        ),
      ).toEqual(expected);
      expect(await viewerCurrencies(api, target)).toEqual(expected);
    });

    test("duplicates are dropped", async ({ api }) => {
      const target = await createOrg(api, "Currency Duplicates Org");
      expect(
        await expectJson(
          await api.owner.put(target.path("/finance/currencies"), {
            currencies: ["EUR", "CHF", "EUR", "CHF"],
          }),
        ),
      ).toEqual({ currency: "CHF", currencies: ["EUR", "CHF"] });
      expect((await viewerCurrencies(api, target)).currencies).toEqual([
        "EUR",
        "CHF",
      ]);
    });

    test("leaves the bank settings as they are", async ({ api }) => {
      const target = await createOrg(api, "Currency Bank Org");
      const body = financeSettings();
      await expectJson(await api.owner.put(target.path("/finance"), body));
      await expectJson(
        await api.owner.put(target.path("/finance/currencies"), {
          currency: "EUR",
        }),
      );
      expect(
        await expectJson(await api.owner.get(target.path("/finance"))),
      ).toEqual({ settings: body });
    });

    test("the default can't be removed from the list", async ({ api }) => {
      const target = await createOrg(api, "Currency Remove Org");
      await expectError(
        await api.owner.put(target.path("/finance/currencies"), {
          currencies: ["EUR", "USD"],
        }),
        400,
        "CHF is the default currency. Choose another default before removing it.",
      );
      await expectError(
        await api.owner.put(target.path("/finance/currencies"), {
          currency: "JPY",
          currencies: ["EUR", "USD"],
        }),
        400,
        "JPY is the default currency. Choose another default before removing it.",
      );
      expect(await viewerCurrencies(api, target)).toEqual({
        currency: "CHF",
        currencies: ["CHF", "EUR", "USD", "GBP"],
      });
    });

    test("refuses unknown currency codes", async ({ api }) => {
      await expectError(
        await api.owner.put(org.path("/finance/currencies"), {
          currency: "QQQ",
        }),
        400,
        "QQQ isn't a known currency.",
      );
      await expectError(
        await api.owner.put(org.path("/finance/currencies"), {
          currencies: ["CHF", "ZZZ"],
        }),
        400,
        "ZZZ isn't a known currency.",
      );
    });

    test("refuses more than 50 currencies", async ({ api }) => {
      const target = await createOrg(api, "Currency Limit Org");
      // biome-ignore format: a list
      const fifty = [
        "CHF", "EUR", "USD", "GBP", "JPY", "AUD", "CAD", "CNY", "SEK", "NOK",
        "DKK", "PLN", "CZK", "HUF", "RON", "BGN", "ISK", "TRY", "ILS", "INR",
        "BRL", "MXN", "ZAR", "NZD", "SGD", "HKD", "KRW", "THB", "MYR", "IDR",
        "PHP", "AED", "SAR", "QAR", "KWD", "BHD", "OMR", "JOD", "EGP", "MAD",
        "TND", "KES", "NGN", "GHS", "ARS", "CLP", "COP", "PEN", "UAH", "GEL",
      ];
      expect(new Set(fifty).size).toBe(50);
      expect(
        await expectJson(
          await api.owner.put(target.path("/finance/currencies"), {
            currencies: fifty,
          }),
        ),
      ).toEqual({ currency: "CHF", currencies: fifty });
      // A new default would make it 51.
      await expectError(
        await api.owner.put(target.path("/finance/currencies"), {
          currency: "KZT",
        }),
        400,
        "Offer at most 50 currencies.",
      );
      expect(await viewerCurrencies(api, target)).toEqual({
        currency: "CHF",
        currencies: fifty,
      });
      // More than 50 in the request itself breaks the schema.
      await expectError(
        await api.owner.put(target.path("/finance/currencies"), {
          currencies: [...fifty, "KZT"],
        }),
        422,
      );
    });

    test("rejects bodies that break the schema", async ({ api }) => {
      for (const body of [
        {},
        { currency: "chf" },
        { currency: "CH" },
        { currency: "CHFF" },
        { currency: 756 },
        { currency: null },
        { currencies: [] },
        { currencies: "CHF" },
        { currencies: ["CHF", "eur"] },
        { currency: "CHF", currencies: ["CHF", 1] },
      ])
        await expectError(
          await api.owner.put(org.path("/finance/currencies"), body),
          422,
        );
    });

    test("records changes in the audit log, and no-ops not at all", async ({
      api,
    }) => {
      const target = await createOrg(api, "Currency Audit Org");
      let since = await lastAuditId(api, target);
      await expectJson(
        await api.owner.put(target.path("/finance/currencies"), {
          currency: "JPY",
          currencies: ["JPY", "CHF", "EUR"],
        }),
      );
      let events = await auditSince(api, target, since);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        action: "finance.currencies_changed",
        entityType: "organization",
        entityId: target.id,
        summary:
          "Expense currencies: made JPY the default; added JPY; removed USD, GBP",
        changes: {
          currency: { from: "CHF", to: "JPY" },
          currencies: {
            from: ["CHF", "EUR", "USD", "GBP"],
            to: ["JPY", "CHF", "EUR"],
          },
        },
      });

      since = present(events[0]).id;
      await expectJson(
        await api.owner.put(target.path("/finance/currencies"), {
          currencies: ["CHF", "EUR", "JPY"],
        }),
      );
      events = await auditSince(api, target, since);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        summary: "Expense currencies: reordered",
        changes: {
          currencies: {
            from: ["JPY", "CHF", "EUR"],
            to: ["CHF", "EUR", "JPY"],
          },
        },
      });
      expect(events[0]?.changes).not.toHaveProperty("currency");

      since = present(events[0]).id;
      expect(
        await expectJson(
          await api.owner.put(target.path("/finance/currencies"), {
            currency: "JPY",
            currencies: ["CHF", "EUR", "JPY"],
          }),
        ),
      ).toEqual({ currency: "JPY", currencies: ["CHF", "EUR", "JPY"] });
      expect(await auditSince(api, target, since)).toEqual([]);
    });
  });
});

test.describe("member payment details", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Payment Details Org");
  });

  /** A roster entry without an account, for details nobody else touches. */
  async function addMember(api: Clients, name = "Payee") {
    const member = newMember({ id: uid(`${org.slug}-payee`), name });
    await expectJson(await api.owner.post(org.path("/team"), member));
    return member.id;
  }

  test.describe("GET /members/:memberId/payment-details", () => {
    test("is null when nothing is saved", async ({ api }) => {
      const memberId = await addMember(api);
      expect(
        await expectJson(await api.admin.get(paymentPath(org, memberId))),
      ).toEqual({ details: null });
    });

    test("team members read their own", async ({ api }) => {
      await expectJson(
        await api.member.delete(paymentPath(org, org.ids.member)),
      );
      expect(
        await expectJson(
          await api.member.get(paymentPath(org, org.ids.member)),
        ),
      ).toEqual({ details: null });
    });

    test("team members may not read anyone else's", async ({ api }) => {
      for (const memberId of [org.ids.owner, org.ids.admin, "no-such-member"])
        await expectError(
          await api.member.get(paymentPath(org, memberId)),
          403,
          "Team members may only see and change their own bank details.",
        );
    });

    test("invalid details are a 400 even for an unknown member", async ({
      api,
    }) => {
      await expectError(
        await api.admin.put(paymentPath(org, "no-such-member"), {
          ...paymentDetails(),
          town: "   ",
        }),
        400,
        "Enter the town: Swiss payment files require it from November 2026.",
      );
    });

    test("an unknown member is 404 for administrators", async ({ api }) => {
      for (const client of [api.owner, api.admin])
        await expectError(
          await client.get(paymentPath(org, "no-such-member")),
          404,
          "Team member not found.",
        );
    });

    test("members of another organization are not found", async ({ api }) => {
      const other = await createOrg(api, "Payment Other Org");
      await expectJson(
        await api.owner.put(
          paymentPath(other, other.ids.admin),
          paymentDetails(),
        ),
      );
      await expectError(
        await api.owner.get(paymentPath(org, other.ids.admin)),
        404,
        "Team member not found.",
      );
      await expectError(
        await api.owner.put(
          paymentPath(org, other.ids.admin),
          paymentDetails(),
        ),
        404,
        "Team member not found.",
      );
      await expectError(
        await api.owner.delete(paymentPath(org, other.ids.admin)),
        404,
        "Team member not found.",
      );
      // The other organization's details are untouched.
      const { details } = await expectJson(
        await api.owner.get(paymentPath(other, other.ids.admin)),
      );
      expect(details).toMatchObject({ iban: IBAN.de });
    });
  });

  test.describe("PUT /members/:memberId/payment-details", () => {
    test("team members save their own, normalized", async ({ api }) => {
      const expected = {
        iban: IBAN.ch,
        bic: "UBSWCHZH",
        street: "Bahnhofstrasse 7",
        postalCode: null,
        town: "Bern",
        country: "CH",
      };
      expect(
        await expectJson(
          await api.member.put(
            paymentPath(org, org.ids.member),
            paymentDetails({
              iban: "ch93 0076 2011-6238 5295 7",
              bic: " ubswchzh ",
              street: "  Bahnhofstrasse 7 ",
              postalCode: "   ",
              town: "  Bern ",
              country: "ch",
            }),
          ),
        ),
      ).toEqual({ details: expected });
      expect(
        await expectJson(
          await api.member.get(paymentPath(org, org.ids.member)),
        ),
      ).toEqual({ details: expected });
      // Administrators see them too.
      expect(
        await expectJson(await api.admin.get(paymentPath(org, org.ids.member))),
      ).toEqual({ details: expected });
    });

    test("optional fields may be null", async ({ api }) => {
      const memberId = await addMember(api);
      const body = paymentDetails({
        bic: null,
        street: null,
        postalCode: null,
      });
      expect(
        await expectJson(await api.owner.put(paymentPath(org, memberId), body)),
      ).toEqual({ details: body });
    });

    test("administrators save anyone's and replace earlier ones", async ({
      api,
    }) => {
      const memberId = await addMember(api);
      await expectJson(
        await api.admin.put(paymentPath(org, memberId), paymentDetails()),
      );
      const replaced = paymentDetails({
        iban: IBAN.gb,
        bic: "NWBKGB2L",
        town: "London",
        country: "GB",
      });
      expect(
        await expectJson(
          await api.owner.put(paymentPath(org, memberId), replaced),
        ),
      ).toEqual({ details: replaced });
      expect(
        await expectJson(await api.admin.get(paymentPath(org, memberId))),
      ).toEqual({ details: replaced });
      // An administrator's own details work as well.
      await expectJson(
        await api.admin.put(paymentPath(org, org.ids.admin), paymentDetails()),
      );
    });

    test("team members may not change anyone else's", async ({ api }) => {
      for (const memberId of [org.ids.owner, org.ids.admin, "no-such-member"])
        await expectError(
          await api.member.put(paymentPath(org, memberId), paymentDetails()),
          403,
          "Team members may only see and change their own bank details.",
        );
    });

    test("an unknown member is 404 for administrators", async ({ api }) => {
      await expectError(
        await api.admin.put(
          paymentPath(org, "no-such-member"),
          paymentDetails(),
        ),
        404,
        "Team member not found.",
      );
    });

    test("refuses invalid IBANs, naming the member", async ({ api }) => {
      const memberId = await addMember(api, "Iban Person");
      for (const iban of [
        "CH9300762011623852958",
        "DE8937040044053201300",
        "XX",
        "     ",
      ])
        await expectError(
          await api.owner.put(
            paymentPath(org, memberId),
            paymentDetails({ iban }),
          ),
          400,
          "Enter a valid IBAN for Iban Person.",
        );
      expect(
        await expectJson(await api.owner.get(paymentPath(org, memberId))),
      ).toEqual({ details: null });
    });

    test("refuses a QR-IBAN", async ({ api }) => {
      const memberId = await addMember(api);
      await expectError(
        await api.owner.put(
          paymentPath(org, memberId),
          paymentDetails({ iban: IBAN.qr }),
        ),
        400,
        "A QR-IBAN only takes QR-bill payments; enter the ordinary IBAN of the account.",
      );
    });

    test("refuses an invalid BIC", async ({ api }) => {
      const memberId = await addMember(api);
      for (const bic of ["COBADE", "COBADEFFX", "C0BADEFF"])
        await expectError(
          await api.owner.put(
            paymentPath(org, memberId),
            paymentDetails({ bic }),
          ),
          400,
          "Enter a valid BIC with 8 or 11 characters.",
        );
    });

    test("requires a town", async ({ api }) => {
      const memberId = await addMember(api);
      for (const town of ["", "   "])
        await expectError(
          await api.owner.put(
            paymentPath(org, memberId),
            paymentDetails({ town }),
          ),
          400,
          "Enter the town: Swiss payment files require it from November 2026.",
        );
    });

    test("rejects bodies that break the schema", async ({ api }) => {
      const memberId = await addMember(api);
      const { town: _, ...withoutTown } = paymentDetails();
      const { country: __, ...withoutCountry } = paymentDetails();
      const { iban: ___, ...withoutIban } = paymentDetails();
      const { bic: ____, ...withoutBic } = paymentDetails();
      for (const body of [
        {},
        withoutTown,
        withoutCountry,
        withoutIban,
        withoutBic,
        paymentDetails({ iban: "" }),
        paymentDetails({ iban: null }),
        paymentDetails({ iban: "C".repeat(43) }),
        paymentDetails({ bic: "A".repeat(12) }),
        paymentDetails({ street: "s".repeat(71) }),
        paymentDetails({ postalCode: "1".repeat(17) }),
        paymentDetails({ town: "t".repeat(36) }),
        paymentDetails({ town: null }),
        paymentDetails({ country: "CHE" }),
        paymentDetails({ country: "C" }),
        paymentDetails({ country: "C1" }),
        paymentDetails({ country: null }),
      ])
        await expectError(
          await api.owner.put(paymentPath(org, memberId), body),
          422,
        );
    });

    test("records the change in the audit log with the IBAN masked", async ({
      api,
    }) => {
      const memberId = await addMember(api, "Audited Payee");
      let since = await lastAuditId(api, org);
      await expectJson(
        await api.owner.put(
          paymentPath(org, memberId),
          paymentDetails({ iban: IBAN.ch }),
        ),
      );
      let events = await auditSince(api, org, since);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        action: "member.payment_details_updated",
        entityType: "member",
        entityId: memberId,
        summary: "Changed the bank details of Audited Payee",
        changes: {
          before: null,
          after: { ...paymentDetails(), iban: IBAN.chMasked },
        },
      });
      since = present(events[0]).id;
      await expectJson(
        await api.owner.put(
          paymentPath(org, memberId),
          paymentDetails({ iban: IBAN.de }),
        ),
      );
      events = await auditSince(api, org, since);
      expect(events).toHaveLength(1);
      expect(events[0]?.changes).toMatchObject({
        before: { iban: IBAN.chMasked },
        after: { iban: IBAN.deMasked },
      });
      expect(JSON.stringify(events)).not.toContain(IBAN.de);
    });
  });

  test.describe("DELETE /members/:memberId/payment-details", () => {
    test("removes saved details and records it", async ({ api }) => {
      const memberId = await addMember(api, "Leaving Payee");
      await expectJson(
        await api.owner.put(paymentPath(org, memberId), paymentDetails()),
      );
      const since = await lastAuditId(api, org);
      expect(
        await expectJson(await api.admin.delete(paymentPath(org, memberId))),
      ).toEqual({ deleted: true });
      expect(
        await expectJson(await api.admin.get(paymentPath(org, memberId))),
      ).toEqual({ details: null });
      const events = await auditSince(api, org, since);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        action: "member.payment_details_removed",
        entityType: "member",
        entityId: memberId,
        summary: "Removed the bank details of Leaving Payee",
        changes: { before: { ...paymentDetails(), iban: IBAN.deMasked } },
      });
    });

    test("succeeds without saved details and records nothing", async ({
      api,
    }) => {
      const memberId = await addMember(api);
      const since = await lastAuditId(api, org);
      expect(
        await expectJson(await api.owner.delete(paymentPath(org, memberId))),
      ).toEqual({ deleted: true });
      expect(await auditSince(api, org, since)).toEqual([]);
    });

    test("team members remove their own", async ({ api }) => {
      await expectJson(
        await api.member.put(
          paymentPath(org, org.ids.member),
          paymentDetails(),
        ),
      );
      expect(
        await expectJson(
          await api.member.delete(paymentPath(org, org.ids.member)),
        ),
      ).toEqual({ deleted: true });
      expect(
        await expectJson(
          await api.member.get(paymentPath(org, org.ids.member)),
        ),
      ).toEqual({ details: null });
    });

    test("team members may not remove anyone else's", async ({ api }) => {
      await expectJson(
        await api.owner.put(paymentPath(org, org.ids.admin), paymentDetails()),
      );
      for (const memberId of [org.ids.admin, org.ids.owner, "no-such-member"])
        await expectError(
          await api.member.delete(paymentPath(org, memberId)),
          403,
          "Team members may only see and change their own bank details.",
        );
      const { details } = await expectJson(
        await api.owner.get(paymentPath(org, org.ids.admin)),
      );
      expect(details).not.toBeNull();
    });

    test("an unknown member is 404 for administrators", async ({ api }) => {
      await expectError(
        await api.owner.delete(paymentPath(org, "no-such-member")),
        404,
        "Team member not found.",
      );
    });
  });
});
