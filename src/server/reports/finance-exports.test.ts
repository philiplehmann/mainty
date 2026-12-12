import { describe, expect, test } from "bun:test";
import type { PaymentDetails } from "../../shared/types";
import {
  type ExpenseReport,
  type FinanceContext,
  ReportError,
  type ReportLine,
} from "./common";
import { fiscalYear } from "./datev";
import { renderReport } from "./expense-report";
import { spsText } from "./pain001";

const line = (overrides: Partial<ReportLine>): ReportLine => ({
  id: "expense-a1",
  date: "2026-03-02",
  memberId: "ada",
  member: "Ada Lovelace",
  comment: "Fuses",
  amountCents: 1250,
  currency: "CHF",
  status: "approved",
  receipt: null,
  reviewer: null,
  reviewedAt: null,
  reviewNote: "",
  ...overrides,
});

const report = (lines: ReportLine[]): ExpenseReport => ({
  organization: "Facility & Co",
  organizationId: "facility",
  generatedAt: new Date("2026-12-10T09:30:00Z"),
  from: "2026-03-01",
  to: "2026-03-31",
  lines,
});

const swiss: PaymentDetails = {
  iban: "CH5604835012345678009",
  bic: null,
  street: "Bahnhofstrasse 1",
  postalCode: "8001",
  town: "Zürich",
  country: "CH",
};

function finance(overrides: Partial<FinanceContext["settings"]> = {}) {
  return {
    settings: {
      iban: "CH9300762011623852957",
      bic: null,
      expenseAccount: "6500",
      payableAccount: "2030",
      datevConsultant: 1001,
      datevClient: 456,
      fiscalYearStartMonth: 1,
      accountLength: 4,
      ...overrides,
    },
    payees: new Map([
      ["ada", swiss],
      [
        "grace",
        {
          iban: "DE89370400440532013000",
          bic: null,
          street: null,
          postalCode: null,
          town: "Berlin",
          country: "DE",
        },
      ],
    ]),
    executionDate: "2026-12-11",
  } satisfies FinanceContext;
}

const text = (body: string | Uint8Array) =>
  typeof body === "string" ? body : new TextDecoder("latin1").decode(body);

function render(
  lines: ReportLine[],
  format: "pain001" | "datev" | "xbrl-gl" | "journal",
  context = finance(),
) {
  const rendered = renderReport(report(lines), format, context);
  return { ...rendered, text: text(rendered.body) };
}

function failure(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ReportError);
    return (error as Error).message;
  }
  throw new Error("Expected a ReportError.");
}

describe("pain.001 payment file", () => {
  test("pays one transfer per person and currency, approved expenses only", () => {
    const { text: xml, fileName } = render(
      [
        line({}),
        line({ id: "expense-a2", amountCents: 4000, date: "2026-03-05" }),
        line({ id: "expense-a3", status: "reimbursed", amountCents: 999 }),
        line({ id: "expense-a4", status: "pending", amountCents: 999 }),
        line({
          id: "expense-g1",
          memberId: "grace",
          member: "Grace",
          currency: "EUR",
        }),
      ],
      "pain001",
    );
    expect(fileName).toMatch(/^pain001-EXP-20261210093000-[0-9A-F]{4}\.xml$/);
    expect(xml).toContain(
      'xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"',
    );
    expect(xml).toContain("<NbOfTxs>2</NbOfTxs>\n<CtrlSum>65.00</CtrlSum>");
    // Domestic CHF: no service level; the debtor bank comes from the IBAN.
    expect(xml).toContain('<InstdAmt Ccy="CHF">52.50</InstdAmt>');
    expect(xml).toContain(
      "<ClrSysMmbId><ClrSysId><Cd>CHBCC</Cd></ClrSysId><MmbId>00762</MmbId></ClrSysMmbId>",
    );
    expect(xml).toContain(
      "<Ustrd>Expenses 2026-03-02 to 2026-03-05 (2)</Ustrd>",
    );
    expect(xml).toContain(
      "<PstlAdr><StrtNm>Bahnhofstrasse 1</StrtNm><PstCd>8001</PstCd><TwnNm>Zürich</TwnNm><Ctry>CH</Ctry></PstlAdr>",
    );
    // EUR goes as SEPA in its own group.
    expect(xml).toContain(
      "<PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl></PmtTpInf>",
    );
    expect(xml).toContain("<ChrgBr>SLEV</ChrgBr>");
    expect(xml.match(/<PmtInf>/g)).toHaveLength(2);
    expect(xml).toContain("<ReqdExctnDt><Dt>2026-12-11</Dt></ReqdExctnDt>");
    expect(xml).toContain("<Nm>Facility &amp; Co</Nm>");
  });

  test("uses the BIC when the organization has one", () => {
    const { text: xml } = render(
      [line({})],
      "pain001",
      finance({ bic: "UBSWCHZH80A" }),
    );
    expect(xml).toContain(
      "<DbtrAgt><FinInstnId><BICFI>UBSWCHZH80A</BICFI></FinInstnId></DbtrAgt>",
    );
  });

  test("explains what is missing", () => {
    expect(
      failure(() => render([line({})], "pain001", finance({ iban: null }))),
    ).toContain("organization's IBAN");
    expect(
      failure(() =>
        render([line({ memberId: "nobody", member: "Nobody" })], "pain001"),
      ),
    ).toBe("Add bank details for Nobody on their member page first.");
    // CHF to a German account is cross-border and needs the payee's BIC.
    expect(
      failure(() =>
        render([line({ memberId: "grace", member: "Grace" })], "pain001"),
      ),
    ).toContain("Add the BIC of the bank of Grace");
    expect(
      failure(() => render([line({ status: "pending" })], "pain001")),
    ).toContain("no approved expenses");
  });

  test("keeps text within the Swiss character set", () => {
    expect(spsText("Zoë  Ørsted 李", 70)).toBe("Zoë Ørsted");
    expect(spsText("Ελένη", 70)).toBe(".");
    expect(spsText("x".repeat(80), 70)).toHaveLength(70);
  });
});

describe("DATEV posting batch", () => {
  test("writes the EXTF header, 125 columns and Windows-1252", () => {
    const rendered = render(
      [line({ member: "Jürg", comment: "Café" })],
      "datev",
    );
    expect(rendered.fileName).toBe(
      "EXTF_Buchungsstapel_2026-03-01_2026-03-31.csv",
    );
    const rows = rendered.text.split("\r\n");
    expect(rows[0]).toBe(
      '"EXTF";700;21;"Buchungsstapel";13;20261210093000000;;;"Maintenance planner";;1001;456;20260101;4;20260301;20260331;"Spesen 20260301-20260331";;1;;0;"CHF";;;;;;;;;',
    );
    expect(rows[1]?.split(";")).toHaveLength(125);
    expect(rows[2]).toStartWith(
      '12,50;"S";"CHF";;;;6500;2030;;0203;"a1";;;"Jürg: Café";',
    );
    expect(rows[2]?.split(";")).toHaveLength(125);
    expect(rows.at(-1)).toBe("");
    // ü is one byte (0xFC), not UTF-8.
    expect([...(rendered.body as Uint8Array)]).toContain(0xfc);
  });

  test("keeps booking texts from reading as spreadsheet formulas", () => {
    const rendered = render(
      [line({ member: "=HYPERLINK(1)", comment: "x" })],
      "datev",
    );
    const rows = rendered.text.split("\r\n");
    expect(rows[2]).toContain(';"\'=HYPERLINK(1): x";');
  });

  test("fiscal years can start in any month", () => {
    expect(fiscalYear("2026-03-02", 1)).toEqual({
      start: "2026-01-01",
      end: "2026-12-31",
    });
    expect(fiscalYear("2026-03-02", 7)).toEqual({
      start: "2025-07-01",
      end: "2026-06-30",
    });
  });

  test("refuses batches DATEV would reject", () => {
    expect(
      failure(() =>
        render([line({}), line({ id: "expense-e", currency: "EUR" })], "datev"),
      ),
    ).toContain("one currency");
    expect(
      failure(() =>
        render([line({})], "datev", finance({ datevClient: null })),
      ),
    ).toContain("DATEV consultant and client numbers");
    expect(
      failure(() =>
        render([line({})], "datev", finance({ expenseAccount: "EXP-1" })),
      ),
    ).toContain("numeric expense account");
    expect(
      failure(() =>
        render([line({})], "datev", finance({ expenseAccount: "65000" })),
      ),
    ).toContain("expense account needs 4 digits");
    expect(
      failure(() =>
        render([line({})], "datev", finance({ payableAccount: "203" })),
      ),
    ).toContain("payable account needs 4 or 5 digits");
    // A creditor account has one digit more than the ledger accounts.
    expect(
      render([line({})], "datev", finance({ payableAccount: "70001" })).text,
    ).toContain(";6500;70001;");
    expect(
      failure(() =>
        renderReport(
          { ...report([line({})]), from: "2026-11-01", to: "2027-02-28" },
          "datev",
          finance(),
        ),
      ),
    ).toContain("one fiscal year");
  });
});

describe("XBRL GL and journal", () => {
  test("XBRL GL balances each entry with a debit and a credit line", () => {
    const { text: xml, fileName } = render(
      [line({}), line({ id: "expense-x", status: "rejected" })],
      "xbrl-gl",
    );
    expect(fileName).toBe("expenses-2026-03-01-to-2026-03-31.xbrl");
    expect(xml).toContain(
      'xlink:href="http://www.xbrl.org/taxonomy/int/gl/2016-12-01/plt/case-c-b-m/gl-plt-all-2016-12-01.xsd"',
    );
    expect(xml.match(/<gl-cor:entryHeader>/g)).toHaveLength(1);
    expect(xml).toContain(
      '<gl-cor:amount contextRef="now" unitRef="CHF" decimals="2">12.50</gl-cor:amount>',
    );
    expect(xml).toContain(
      '<gl-cor:debitCreditCode contextRef="now">D</gl-cor:debitCreditCode>',
    );
    expect(xml).toContain(
      '<gl-cor:debitCreditCode contextRef="now">C</gl-cor:debitCreditCode>',
    );
    expect(xml).toContain(
      '<xbrli:unit id="CHF"><xbrli:measure>iso4217:CHF</xbrli:measure></xbrli:unit>',
    );
  });

  test("the journal lists debit and credit accounts per expense", () => {
    const { text: rows } = render([line({})], "journal");
    expect(rows).toContain(
      '"2026-03-02","a1","Ada Lovelace: Fuses","6500","2030","12.50","CHF","Ada Lovelace","ada","expense-a1"',
    );
    expect(
      failure(() =>
        render([line({})], "journal", finance({ payableAccount: null })),
      ),
    ).toContain("expense and payable accounts");
  });
});

describe("amounts owed back", () => {
  const repayment = {
    id: "repayment-r1",
    expenseId: "expense-old",
    date: "2026-03-20",
    memberId: "ada",
    member: "Ada Lovelace",
    reason: "Bought twice",
    amountCents: 300,
    currency: "CHF",
  };
  const withRepayments = (lines: ReportLine[]): ExpenseReport => ({
    ...report(lines),
    repayments: [repayment],
  });
  const owing = (cents: number) => ({
    ...finance(),
    owedBack: new Map([["ada|CHF", cents]]),
  });

  test("the payment file keeps what is owed back from the transfer", () => {
    const xml = text(
      renderReport(
        report([line({}), line({ id: "expense-a2", amountCents: 4000 })]),
        "pain001",
        owing(300),
      ).body,
    );
    expect(xml).toContain('<InstdAmt Ccy="CHF">49.50</InstdAmt>');
    expect(xml).toContain("<CtrlSum>49.50</CtrlSum>");
    expect(xml).toContain(
      "<Ustrd>Expenses 2026-03-02 (2) less 3.00 owed back</Ustrd>",
    );
  });

  test("a transfer that is owed back entirely is left out", () => {
    const lines = [
      line({}),
      line({
        id: "expense-g1",
        memberId: "grace",
        member: "Grace",
        currency: "EUR",
      }),
    ];
    const xml = text(renderReport(report(lines), "pain001", owing(5000)).body);
    expect(xml).toContain("<NbOfTxs>1</NbOfTxs>");
    expect(xml).not.toContain('Ccy="CHF"');
    expect(
      failure(() => renderReport(report([line({})]), "pain001", owing(1250))),
    ).toContain("nothing to pay");
  });

  test("the journal reverses the posting", () => {
    const rows = text(
      renderReport(withRepayments([line({})]), "journal", finance()).body,
    );
    expect(rows).toContain(
      '"2026-03-20","repayment-r1","Owed back by Ada Lovelace: Bought twice","2030","6500","3.00","CHF","Ada Lovelace","ada","expense-old"',
    );
    // A period with only a correction still exports it.
    const only = text(
      renderReport(withRepayments([]), "journal", finance()).body,
    );
    expect(only).toContain('"repayment-r1"');
  });

  test("DATEV credits the expense account", () => {
    const rows = text(
      renderReport(withRepayments([line({})]), "datev", finance()).body,
    ).split("\r\n");
    expect(rows[3]).toStartWith(
      '3,00;"H";"CHF";;;;6500;2030;;2003;"repayment-r1";;;"Owed back Ada Lovelace: Bought twice";',
    );
  });

  test("XBRL GL books it as its own balanced entry", () => {
    const xml = text(
      renderReport(withRepayments([line({})]), "xbrl-gl", finance()).body,
    );
    expect(xml.match(/<gl-cor:entryHeader>/g)).toHaveLength(2);
    const entry = xml.slice(xml.lastIndexOf("<gl-cor:entryHeader>"));
    expect(entry).toContain("repayment-r1");
    expect(entry.indexOf(">2030<")).toBeLessThan(entry.indexOf(">6500<"));
    expect(entry).toContain(
      '<gl-cor:amount contextRef="now" unitRef="CHF" decimals="2">3.00</gl-cor:amount>',
    );
  });
});
