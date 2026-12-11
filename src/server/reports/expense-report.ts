import { type ExpenseStatus, expenseStatusValues } from "../../shared/types";
import {
  amount,
  csv,
  type ExpenseReport,
  type FinanceContext,
  type ReportLine,
} from "./common";
import { datev } from "./datev";
import { journal } from "./journal";
import { pain001 } from "./pain001";
import {
  fit,
  PAGE,
  type Page,
  pdf,
  type TextItem,
  textWidth,
  wrap,
} from "./pdf";
import { xbrlGl } from "./xbrl-gl";
import { type Cell, type Row, xlsx } from "./xlsx";

export const reportFormats = [
  "xlsx",
  "pdf",
  "csv",
  "pain001",
  "datev",
  "xbrl-gl",
  "journal",
] as const;
export type ReportFormat = (typeof reportFormats)[number];

/** Payment and accounting files: administrators only, need finance settings. */
export const financeFormats: ReadonlySet<ReportFormat> = new Set([
  "pain001",
  "datev",
  "xbrl-gl",
  "journal",
]);

export interface CurrencyTotal {
  currency: string;
  byStatus: Record<ExpenseStatus, number>;
  /** Everything except rejected expenses, in cents. */
  claimed: number;
}

const statusLabels: Record<ExpenseStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  reimbursed: "Reimbursed",
};

/** Totals per currency (alphabetical), in cents. */
export function currencyTotals(lines: ReportLine[]): CurrencyTotal[] {
  const totals = new Map<string, CurrencyTotal>();
  for (const line of lines) {
    let total = totals.get(line.currency);
    if (!total) {
      total = {
        currency: line.currency,
        byStatus: { pending: 0, approved: 0, rejected: 0, reimbursed: 0 },
        claimed: 0,
      };
      totals.set(line.currency, total);
    }
    total.byStatus[line.status] += line.amountCents;
    if (line.status !== "rejected") total.claimed += line.amountCents;
  }
  return [...totals.values()].sort((a, b) =>
    a.currency.localeCompare(b.currency),
  );
}

function periodLabel(report: ExpenseReport): string {
  if (report.from && report.to) return `${report.from} – ${report.to}`;
  if (report.from) return `From ${report.from}`;
  if (report.to) return `Until ${report.to}`;
  return "All dates";
}

function generatedLabel(at: Date): string {
  return `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function fileName(report: ExpenseReport, extension: string): string {
  const period =
    report.from || report.to
      ? `${report.from ?? "start"}-to-${report.to ?? "today"}`
      : "all";
  return `expenses-${period}${report.status ? `-${report.status}` : ""}.${extension}`;
}

const columns = [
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
];

/**
 * RFC 4180 CSV, one expense per row and no totals, so it imports cleanly.
 */
function toCsv(report: ExpenseReport): string {
  return csv([
    columns,
    ...report.lines.map((line) => [
      line.date,
      line.member,
      line.comment,
      amount(line.amountCents),
      line.currency,
      line.status,
      line.receipt ?? "",
      line.reviewer ?? "",
      line.reviewedAt ?? "",
      line.reviewNote,
      line.memberId,
      line.id,
    ]),
  ]);
}

function toXlsx(report: ExpenseReport): Uint8Array<ArrayBuffer> {
  const expenseRows: Row[] = [
    { cells: columns, bold: true },
    ...report.lines.map((line) => ({
      cells: [
        { date: line.date },
        line.member,
        line.comment,
        { amount: line.amountCents / 100 },
        line.currency,
        statusLabels[line.status],
        line.receipt,
        line.reviewer,
        line.reviewedAt ? { date: line.reviewedAt.slice(0, 10) } : null,
        line.reviewNote || null,
        line.memberId,
        line.id,
      ] satisfies Cell[],
    })),
  ];
  const totals = currencyTotals(report.lines);
  const header = 7; // row number of the totals header below
  // Formulas recalculate when someone edits the expenses sheet.
  const sumFor = (row: number, status: ExpenseStatus) =>
    `SUMIFS(Expenses!$D:$D,Expenses!$E:$E,$A${row},Expenses!$F:$F,"${statusLabels[status]}")`;
  const summaryRows: Row[] = [
    { cells: ["Expense report"], bold: true },
    { cells: ["Organization", report.organization] },
    { cells: ["Period", periodLabel(report)] },
    {
      cells: [
        "Status",
        report.status ? statusLabels[report.status] : "All statuses",
      ],
    },
    { cells: ["Member", report.member ?? "Everyone"] },
    { cells: ["Generated", generatedLabel(report.generatedAt)] },
    {
      cells: [
        "Currency",
        ...expenseStatusValues.map((status) => statusLabels[status]),
        "Total (excl. rejected)",
      ],
      bold: true,
    },
    ...totals.map((total, index) => {
      const row = header + 1 + index;
      return {
        cells: [
          total.currency,
          ...expenseStatusValues.map((status) => ({
            formula: sumFor(row, status),
            value: total.byStatus[status] / 100,
            format: "amount" as const,
          })),
          {
            formula: `B${row}+C${row}+E${row}`,
            value: total.claimed / 100,
            format: "amount" as const,
          },
        ],
      };
    }),
  ];
  return xlsx(
    [
      {
        name: "Expenses",
        widths: [12, 22, 48, 12, 10, 12, 28, 22, 12, 32, 24, 24],
        rows: expenseRows,
        tableRows: expenseRows.length,
      },
      {
        name: "Summary",
        widths: [16, 14, 14, 14, 14, 22],
        rows: summaryRows,
      },
    ],
    `Expense report – ${report.organization}`,
  );
}

const money = new Intl.NumberFormat("de-CH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const formatCents = (cents: number) => money.format(cents / 100);

const MARGIN = 36;
const CONTENT = PAGE.width - 2 * MARGIN;
const BODY = 9;
const LEADING = 12;
const FOOTER_Y = PAGE.height - 20;
const BOTTOM = PAGE.height - 44;

interface Column {
  label: string;
  width: number;
  align?: "right";
}

function toPdf(report: ExpenseReport): Uint8Array<ArrayBuffer> {
  const tableColumns: Column[] = [
    { label: "Date", width: 62 },
    { label: "Member", width: 120 },
    { label: "Description", width: 0 },
    { label: "Status", width: 70 },
    { label: "Receipt", width: 50 },
    { label: "Amount", width: 84, align: "right" },
    { label: "Currency", width: 50 },
  ];
  tableColumns[2].width =
    CONTENT - tableColumns.reduce((sum, column) => sum + column.width, 0);
  const xs: number[] = [];
  tableColumns.reduce((x, column) => {
    xs.push(x);
    return x + column.width;
  }, MARGIN);
  const PAD = 4;

  const pages: Page[] = [];
  let page!: Page;
  let y = 0;

  function text(item: TextItem) {
    page.texts.push(item);
  }

  function header(columnsToDraw: Column[], positions: number[]) {
    page.rects.push({
      x: MARGIN,
      y,
      width: columnsToDraw.reduce((sum, column) => sum + column.width, 0),
      height: 18,
      gray: 0.93,
    });
    columnsToDraw.forEach((column, i) => {
      text({
        x:
          column.align === "right"
            ? positions[i] + column.width - PAD
            : positions[i] + PAD,
        y: y + 12.5,
        text: column.label,
        size: 8.5,
        bold: true,
        align: column.align,
      });
    });
    y += 18;
  }

  function newPage(withTableHeader: boolean) {
    page = { texts: [], lines: [], rects: [] };
    pages.push(page);
    y = MARGIN;
    if (pages.length === 1) {
      text({
        x: MARGIN,
        y: y + 16,
        text: "Expense report",
        size: 18,
        bold: true,
      });
      text({
        x: PAGE.width - MARGIN,
        y: y + 16,
        text: `Generated ${generatedLabel(report.generatedAt)}`,
        size: 8,
        gray: 0.4,
        align: "right",
      });
      y += 34;
      text({ x: MARGIN, y, text: report.organization, size: 11, bold: true });
      y += 15;
      const filters = [
        `Period: ${periodLabel(report)}`,
        `Status: ${report.status ? statusLabels[report.status] : "All"}`,
        `Member: ${report.member ?? "Everyone"}`,
        `${report.lines.length} ${report.lines.length === 1 ? "expense" : "expenses"}`,
      ].join("   ·   ");
      text({ x: MARGIN, y, text: filters, size: 9, gray: 0.3 });
      y += 18;
    } else y += 4;
    if (withTableHeader) header(tableColumns, xs);
  }

  newPage(true);
  if (!report.lines.length) {
    y += 20;
    text({
      x: MARGIN + PAD,
      y,
      text: "No expenses match this report.",
      size: BODY,
      gray: 0.4,
    });
    y += 10;
  }
  for (const line of report.lines) {
    const description = wrap(
      line.comment,
      tableColumns[2].width - 2 * PAD,
      BODY,
      false,
      3,
    );
    const note = line.reviewNote
      ? wrap(
          `Note: ${line.reviewNote}`,
          tableColumns[2].width - 2 * PAD,
          8,
          false,
          2,
        )
      : [];
    const height = (description.length + note.length) * LEADING + 6;
    if (y + height > BOTTOM) newPage(true);
    const baseline = y + 12;
    const cells = [
      line.date,
      fit(line.member, tableColumns[1].width - 2 * PAD, BODY),
      null,
      statusLabels[line.status],
      line.receipt ? "Yes" : "No",
      formatCents(line.amountCents),
      line.currency,
    ];
    cells.forEach((cell, i) => {
      if (cell === null) return;
      const column = tableColumns[i];
      text({
        x: column.align === "right" ? xs[i] + column.width - PAD : xs[i] + PAD,
        y: baseline,
        text: cell,
        size: BODY,
        align: column.align,
        gray: i === 4 && !line.receipt ? 0.45 : 0,
      });
    });
    description.forEach((part, i) => {
      text({
        x: xs[2] + PAD,
        y: baseline + i * LEADING,
        text: part,
        size: BODY,
      });
    });
    note.forEach((part, i) => {
      text({
        x: xs[2] + PAD,
        y: baseline + (description.length + i) * LEADING,
        text: part,
        size: 8,
        gray: 0.4,
      });
    });
    y += height;
    page.lines.push({
      x1: MARGIN,
      y1: y,
      x2: MARGIN + CONTENT,
      y2: y,
      gray: 0.85,
    });
  }

  // Totals per currency.
  const totals = currencyTotals(report.lines);
  if (totals.length) {
    const summaryColumns: Column[] = [
      { label: "Currency", width: 70 },
      ...expenseStatusValues.map((status) => ({
        label: statusLabels[status],
        width: 100,
        align: "right" as const,
      })),
      { label: "Total (excl. rejected)", width: 140, align: "right" },
    ];
    const summaryXs: number[] = [];
    summaryColumns.reduce((x, column) => {
      summaryXs.push(x);
      return x + column.width;
    }, MARGIN);
    const needed = 26 + 18 + totals.length * 16;
    if (y + needed > BOTTOM) newPage(false);
    y += 22;
    text({ x: MARGIN, y, text: "Totals", size: 11, bold: true });
    y += 8;
    header(summaryColumns, summaryXs);
    for (const total of totals) {
      const values = [
        total.currency,
        ...expenseStatusValues.map((status) =>
          total.byStatus[status] ? formatCents(total.byStatus[status]) : "–",
        ),
        formatCents(total.claimed),
      ];
      values.forEach((value, i) => {
        const column = summaryColumns[i];
        text({
          x:
            column.align === "right"
              ? summaryXs[i] + column.width - PAD
              : summaryXs[i] + PAD,
          y: y + 12,
          text: value,
          size: BODY,
          bold: i === values.length - 1,
          align: column.align,
        });
      });
      y += 16;
    }
  }

  const footer = `${report.organization} · Expense report · ${periodLabel(report)}`;
  pages.forEach((p, index) => {
    const label = `Page ${index + 1} of ${pages.length}`;
    p.texts.push(
      {
        x: MARGIN,
        y: FOOTER_Y,
        text: fit(footer, CONTENT - textWidth(label, 8) - 20, 8),
        size: 8,
        gray: 0.45,
      },
      {
        x: PAGE.width - MARGIN,
        y: FOOTER_Y,
        text: label,
        size: 8,
        gray: 0.45,
        align: "right",
      },
    );
  });
  return pdf(pages, { title: `Expense report – ${report.organization}` });
}

export interface RenderedReport {
  body: Uint8Array<ArrayBuffer> | string;
  type: string;
  fileName: string;
}

/**
 * Renders a report. Payment and accounting formats need `finance` and throw a
 * `ReportError` when settings or bank details are missing.
 */
export function renderReport(
  report: ExpenseReport,
  format: ReportFormat,
  finance?: FinanceContext,
): RenderedReport {
  const csvType = "text/csv; charset=utf-8";
  switch (format) {
    case "csv":
      return {
        body: toCsv(report),
        type: csvType,
        fileName: fileName(report, "csv"),
      };
    case "xlsx":
      return {
        body: toXlsx(report),
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        fileName: fileName(report, "xlsx"),
      };
    case "pdf":
      return {
        body: toPdf(report),
        type: "application/pdf",
        fileName: fileName(report, "pdf"),
      };
  }
  if (!finance) throw new Error(`The ${format} format needs finance settings.`);
  switch (format) {
    case "pain001": {
      const { xml, messageId } = pain001(report, finance);
      return {
        body: xml,
        type: "application/xml; charset=utf-8",
        fileName: `pain001-${messageId}.xml`,
      };
    }
    case "datev": {
      const { bytes, from, to } = datev(report, finance);
      // DATEV recognizes import files by the EXTF_ prefix.
      return {
        body: bytes,
        type: "text/csv; charset=windows-1252",
        fileName: `EXTF_Buchungsstapel_${from}_${to}.csv`,
      };
    }
    case "xbrl-gl":
      return {
        body: xbrlGl(report, finance),
        type: "application/xml; charset=utf-8",
        fileName: fileName(report, "xbrl"),
      };
    case "journal":
      return {
        body: journal(report, finance),
        type: csvType,
        fileName: fileName(report, "journal.csv"),
      };
  }
}
