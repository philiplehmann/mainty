/**
 * XBRL Global Ledger (2016-12-01 taxonomy) instance: a journal with one entry
 * per approved expense, debiting the expense account and crediting the
 * payable account, and one reversing entry per amount owed back. Element order follows the GL content models.
 */
import {
  bookable,
  dateRange,
  documentNumber,
  type ExpenseReport,
  type FinanceContext,
  ledgerAccounts,
  ReportError,
  type ReportLine,
  xmlText,
} from "./common";

const GL = "http://www.xbrl.org/int/gl";
const VERSION = "2016-12-01";
const XBRL_GL_SCHEMA = `http://www.xbrl.org/taxonomy/int/gl/${VERSION}/plt/case-c-b-m/gl-plt-all-${VERSION}.xsd`;
const CONTEXT = "now";

/** A non-numeric item: every GL item needs the context. */
function item(tag: string, value: string): string {
  return value
    ? `<${tag} contextRef="${CONTEXT}">${xmlText(value)}</${tag}>`
    : "";
}

type Posting = Pick<
  ReportLine,
  "id" | "date" | "memberId" | "member" | "comment" | "amountCents" | "currency"
>;

function detail(
  line: Posting,
  lineNumber: number,
  account: { id: string; description: string },
  side: "D" | "C",
): string {
  return [
    "<gl-cor:entryDetail>",
    item("gl-cor:lineNumber", String(lineNumber)),
    "<gl-cor:account>",
    item("gl-cor:accountMainID", account.id),
    item("gl-cor:accountMainDescription", account.description),
    "</gl-cor:account>",
    `<gl-cor:amount contextRef="${CONTEXT}" unitRef="${line.currency}" decimals="2">${(line.amountCents / 100).toFixed(2)}</gl-cor:amount>`,
    item("gl-muc:amountCurrency", `iso4217:${line.currency}`),
    item("gl-cor:debitCreditCode", side),
    item("gl-cor:postingDate", line.date),
    "<gl-cor:identifierReference>",
    item("gl-cor:identifierCode", line.memberId),
    item("gl-cor:identifierDescription", line.member),
    item("gl-cor:identifierType", "employee"),
    "</gl-cor:identifierReference>",
    item("gl-cor:documentType", "voucher"),
    item("gl-cor:documentNumber", documentNumber(line.id)),
    item("gl-cor:documentDate", line.date),
    item("gl-cor:detailComment", line.comment),
    "</gl-cor:entryDetail>",
  ].join("");
}

export function xbrlGl(report: ExpenseReport, finance: FinanceContext): string {
  const accounts = ledgerAccounts(finance.settings);
  const lines = bookable(report.lines);
  const repayments: Posting[] = (report.repayments ?? []).map((repayment) => ({
    ...repayment,
    comment: `Owed back: ${repayment.reason}`,
  }));
  if (!lines.length && !repayments.length)
    throw new ReportError("There are no approved expenses in this period.");
  const all = [...lines, ...repayments];
  const { from, to } = dateRange(report, all);
  const today = report.generatedAt.toISOString().slice(0, 10);
  const currencies = [...new Set(all.map((line) => line.currency))].sort();
  const expense = { id: accounts.expense, description: "Expenses" };
  const payable = { id: accounts.payable, description: "Payable to employees" };

  const entries = lines.map((line) =>
    [
      "<gl-cor:entryHeader>",
      item("gl-cor:enteredDate", today),
      item("gl-cor:entryNumber", documentNumber(line.id)),
      item("gl-cor:entryComment", `${line.member}: ${line.comment}`),
      detail(line, 1, expense, "D"),
      detail(line, 2, payable, "C"),
      "</gl-cor:entryHeader>",
    ].join(""),
  );
  for (const repayment of repayments)
    entries.push(
      [
        "<gl-cor:entryHeader>",
        item("gl-cor:enteredDate", today),
        item("gl-cor:entryNumber", documentNumber(repayment.id)),
        item(
          "gl-cor:entryComment",
          `${repayment.member}: ${repayment.comment}`,
        ),
        detail(repayment, 1, payable, "D"),
        detail(repayment, 2, expense, "C"),
        "</gl-cor:entryHeader>",
      ].join(""),
    );

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:iso4217="http://www.xbrl.org/2003/iso4217" xmlns:gl-cor="${GL}/cor/${VERSION}" xmlns:gl-bus="${GL}/bus/${VERSION}" xmlns:gl-muc="${GL}/muc/${VERSION}">`,
    `<link:schemaRef xlink:type="simple" xlink:arcrole="http://www.w3.org/1999/xlink/properties/linkbase" xlink:href="${XBRL_GL_SCHEMA}"/>`,
    `<xbrli:context id="${CONTEXT}"><xbrli:entity><xbrli:identifier scheme="urn:maintenance-planner:organization">${xmlText(report.organizationId)}</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:instant>${today}</xbrli:instant></xbrli:period></xbrli:context>`,
    ...currencies.map(
      (currency) =>
        `<xbrli:unit id="${currency}"><xbrli:measure>iso4217:${currency}</xbrli:measure></xbrli:unit>`,
    ),
    "<gl-cor:accountingEntries>",
    "<gl-cor:documentInfo>",
    item("gl-cor:entriesType", "journal"),
    item(
      "gl-cor:uniqueID",
      `expenses-${report.organizationId}-${report.generatedAt.toISOString()}`,
    ),
    item("gl-cor:creationDate", today),
    item("gl-cor:entriesComment", `Approved expenses ${from} to ${to}`),
    item("gl-cor:periodCoveredStart", from),
    item("gl-cor:periodCoveredEnd", to),
    item("gl-bus:sourceApplication", "Maintenance planner"),
    "</gl-cor:documentInfo>",
    "<gl-cor:entityInformation>",
    "<gl-bus:organizationIdentifiers>",
    item("gl-bus:organizationIdentifier", report.organizationId),
    item("gl-bus:organizationDescription", report.organization),
    "</gl-bus:organizationIdentifiers>",
    "</gl-cor:entityInformation>",
    ...entries,
    "</gl-cor:accountingEntries>",
    "</xbrli:xbrl>",
    "",
  ].join("\n");
}
