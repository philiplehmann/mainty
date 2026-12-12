import { describe, expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import type { ExpenseReport, ReportLine } from "./common";
import { currencyTotals, renderReport } from "./expense-report";
import { fit, textWidth, wrap } from "./pdf";
import { columnName, excelDate } from "./xlsx";
import { zip } from "./zip";

/** Reads every entry back through the central directory, checking CRCs. */
function unzip(archive: Uint8Array): Map<string, string> {
  const view = new DataView(archive.buffer, archive.byteOffset);
  const end = archive.byteLength - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map<string, string>();
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const crc = view.getUint32(at + 16, true);
    const packedSize = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(archive.slice(at + 46, at + 46 + nameLength));
    const dataStart = local + 30 + view.getUint16(local + 26, true);
    const data = inflateRawSync(
      archive.slice(dataStart, dataStart + packedSize),
    );
    expect(Bun.hash.crc32(data)).toBe(crc);
    files.set(name, decoder.decode(data));
    at += 46 + nameLength;
  }
  return files;
}

const line = (overrides: Partial<ReportLine>): ReportLine => ({
  id: "expense-1",
  date: "2026-03-02",
  memberId: "member-ada",
  member: "Ada Lovelace",
  comment: "Screws",
  amountCents: 1250,
  currency: "CHF",
  status: "approved",
  receipt: "receipt.pdf",
  reviewer: "Grace Hopper",
  reviewedAt: "2026-03-05T08:00:00.000Z",
  reviewNote: "",
  ...overrides,
});

const report: ExpenseReport = {
  organization: "Facility & Co",
  organizationId: "facility",
  generatedAt: new Date("2026-04-01T09:30:00Z"),
  from: "2026-03-01",
  to: "2026-03-31",
  lines: [
    line({}),
    line({
      id: "expense-2",
      member: "Jürg Müller",
      comment: '=HYPERLINK("x") <b>',
      amountCents: 4000,
      currency: "EUR",
      status: "rejected",
      receipt: null,
      reviewNote: "Private",
    }),
    line({ id: "expense-3", amountCents: 750, status: "pending" }),
  ],
};

describe("zip", () => {
  test("round-trips entries", () => {
    const files = unzip(
      zip([
        { name: "a.txt", data: "hello" },
        { name: "dir/ü.xml", data: "<x>ä</x>".repeat(100) },
      ]),
    );
    expect(files.get("a.txt")).toBe("hello");
    expect(files.get("dir/ü.xml")).toBe("<x>ä</x>".repeat(100));
  });
});

describe("xlsx helpers", () => {
  test("names columns like Excel", () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual([
      "A",
      "Z",
      "AA",
      "AB",
      "ZZ",
      "AAA",
    ]);
  });

  test("converts dates to serial numbers", () => {
    expect(excelDate("1900-03-01")).toBe(61);
    expect(excelDate("2026-01-01")).toBe(46023);
  });
});

describe("pdf text layout", () => {
  test("measures Helvetica text", () => {
    expect(textWidth("Hello", 10)).toBeCloseTo(22.78);
    expect(textWidth("Hello", 10, true)).toBeGreaterThan(
      textWidth("Hello", 10),
    );
    expect(textWidth("ä", 10)).toBe(textWidth("a", 10));
  });

  test("wraps words and shortens what does not fit", () => {
    const lines = wrap("one two three four five six", 40, 10);
    expect(lines.length).toBeGreaterThan(1);
    for (const part of lines)
      expect(textWidth(part, 10)).toBeLessThanOrEqual(40);
    const capped = wrap("one two three four five six", 40, 10, false, 2);
    expect(capped).toHaveLength(2);
    expect(capped[1]?.endsWith("…")).toBe(true);
    expect(fit("A very long name indeed", 50, 10).endsWith("…")).toBe(true);
    expect(fit("Short", 50, 10)).toBe("Short");
  });
});

describe("expense reports", () => {
  test("totals per currency and status, excluding rejected from the claim", () => {
    expect(currencyTotals(report.lines)).toEqual([
      {
        currency: "CHF",
        byStatus: { pending: 750, approved: 1250, rejected: 0, reimbursed: 0 },
        claimed: 2000,
      },
      {
        currency: "EUR",
        byStatus: { pending: 0, approved: 0, rejected: 4000, reimbursed: 0 },
        claimed: 0,
      },
    ]);
  });

  test("names files after the period and status", () => {
    expect(renderReport(report, "pdf").fileName).toBe(
      "expenses-2026-03-01-to-2026-03-31.pdf",
    );
    expect(
      renderReport(
        { ...report, from: undefined, to: undefined, status: "approved" },
        "xlsx",
      ).fileName,
    ).toBe("expenses-all-approved.xlsx");
  });

  test("CSV has one row per expense and neutralizes formulas", () => {
    const { body, type } = renderReport(report, "csv");
    expect(type).toStartWith("text/csv");
    const rows = String(body).replace("\uFEFF", "").trimEnd().split("\r\n");
    expect(rows).toHaveLength(4);
    expect(rows[0]).toStartWith('"Date","Member","Description","Amount"');
    expect(rows[1]).toBe(
      '"2026-03-02","Ada Lovelace","Screws","12.50","CHF","approved","receipt.pdf","Grace Hopper","2026-03-05T08:00:00.000Z","","member-ada","expense-1"',
    );
    expect(rows[2]).toContain('"\'=HYPERLINK(""x"") <b>"');
  });

  test("XLSX holds typed cells, escaped text and live totals", () => {
    const files = unzip(renderReport(report, "xlsx").body as Uint8Array);
    expect([...files.keys()][0]).toBe("[Content_Types].xml");
    const expenses = files.get("xl/worksheets/sheet1.xml") ?? "";
    expect(expenses).toContain(
      `<c r="A2" s="2"><v>${excelDate("2026-03-02")}</v></c>`,
    );
    expect(expenses).toContain('<c r="D2" s="4"><v>12.5</v></c>');
    // Text stays text: no formula is created from user input.
    expect(expenses).toContain("=HYPERLINK(&quot;x&quot;) &lt;b&gt;");
    expect(expenses).not.toContain("<f>");
    expect(expenses).toContain('<autoFilter ref="A1:L4"/>');
    const summary = files.get("xl/worksheets/sheet2.xml") ?? "";
    expect(summary).toContain(
      "<f>SUMIFS(Expenses!$D:$D,Expenses!$E:$E,$A8,Expenses!$F:$F,&quot;Approved&quot;)</f><v>12.5</v>",
    );
    expect(summary).toContain("<f>B8+C8+E8</f><v>20</v>");
    expect(files.get("docProps/core.xml")).toContain("Facility &amp; Co");
  });

  test("PDF is well-formed with a valid cross-reference table", () => {
    const bytes = renderReport(report, "pdf").body as Uint8Array;
    const text = new TextDecoder("latin1").decode(bytes);
    expect(text).toStartWith("%PDF-1.4");
    expect(text.trimEnd()).toEndWith("%%EOF");
    const startxref = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(text.slice(startxref, startxref + 4)).toBe("xref");
    const offsets = [...text.slice(startxref).matchAll(/(\d{10}) 00000 n/g)];
    offsets.forEach((match, index) => {
      expect(text.slice(Number(match[1]))).toStartWith(`${index + 1} 0 obj`);
    });
    // "Müller" in WinAnsi: ü is 0xFC.
    expect(text).toContain(
      `<${[..."Jürg Müller"].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("")}>`,
    );
  });

  test("PDF lists the stated number of pages", () => {
    const many = {
      ...report,
      lines: Array.from({ length: 80 }, (_, i) =>
        line({ id: `expense-${i}`, comment: "Item ".repeat(i % 40) || "x" }),
      ),
    };
    const text = new TextDecoder("latin1").decode(
      renderReport(many, "pdf").body as Uint8Array,
    );
    const count = Number(/\/Count (\d+)/.exec(text)?.[1]);
    expect(count).toBeGreaterThan(1);
    expect(text.match(/\/Type \/Page /g)).toHaveLength(count);
  });
});
