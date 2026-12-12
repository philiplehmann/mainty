/**
 * DATEV format (EXTF, version 700) posting batch ("Buchungsstapel", format
 * category 21, format version 13): one posting per approved expense, debiting
 * the expense account against the payable account.
 */

import { centsToDecimal } from "../../shared/currency";
import {
  addMonthsISO,
  compactISODate as compact,
  lastDayOfMonthISO,
} from "../../shared/dates";
import {
  bookkeeping,
  dateRange,
  documentNumber,
  type ExpenseReport,
  type FinanceContext,
  ReportError,
} from "./common";
import { encodeCp1252 } from "./cp1252";

const HEADER_FIELDS = 31;
const BOOKING_COLUMNS = 125;

/** The 125 posting batch column names, in order. */
const columnNames = [
  "Umsatz (ohne Soll/Haben-Kz)",
  "Soll/Haben-Kennzeichen",
  "WKZ Umsatz",
  "Kurs",
  "Basisumsatz",
  "WKZ Basisumsatz",
  "Konto",
  "Gegenkonto (ohne BU-Schlüssel)",
  "BU-Schlüssel",
  "Belegdatum",
  "Belegfeld 1",
  "Belegfeld 2",
  "Skonto",
  "Buchungstext",
  "Postensperre",
  "Diverse Adressnummer",
  "Geschäftspartnerbank",
  "Sachverhalt",
  "Zinssperre",
  "Beleglink",
  ...Array.from({ length: 8 }, (_, i) => [
    `Beleginfo – Art ${i + 1}`,
    `Beleginfo – Inhalt ${i + 1}`,
  ]).flat(),
  "KOST1 – Kostenstelle",
  "KOST2 – Kostenstelle",
  "Kost Menge",
  "EU-Land u. USt-IdNr.",
  "EU-Steuersatz",
  "Abw. Versteuerungsart",
  "Sachverhalt L+L",
  "Funktionsergänzung L+L",
  "BU 49 Hauptfunktionstyp",
  "BU 49 Hauptfunktionsnummer",
  "BU 49 Funktionsergänzung",
  ...Array.from({ length: 20 }, (_, i) => [
    `Zusatzinformation – Art ${i + 1}`,
    `Zusatzinformation – Inhalt ${i + 1}`,
  ]).flat(),
  "Stück",
  "Gewicht",
  "Zahlweise",
  "Forderungsart",
  "Veranlagungsjahr",
  "Zugeordnete Fälligkeit",
  "Skontotyp",
  "Auftragsnummer",
  "Buchungstyp",
  "USt-Schlüssel (Anzahlungen)",
  "EU-Mitgliedstaat (Anzahlungen)",
  "Sachverhalt L+L (Anzahlungen)",
  "EU-Steuersatz (Anzahlungen)",
  "Erlöskonto (Anzahlungen)",
  "Herkunft-Kz",
  "Leerfeld",
  "KOST-Datum",
  "SEPA-Mandatsreferenz",
  "Skontosperre",
  "Gesellschaftername",
  "Beteiligtennummer",
  "Identifikationsnummer",
  "Zeichnernummer",
  "Postensperre bis",
  "Bezeichnung",
  "Kennzeichen",
  "Festschreibung",
  "Leistungsdatum",
  "Datum Zuord.",
  "Fälligkeit",
  "Generalumkehr",
  "Steuersatz",
  "Land",
  "Abrechnungsreferent",
  "BVV-Position",
  "EU-Mitgliedstaat u. UStID (Ursprung)",
  "EU-Steuersatz (Ursprung)",
  "Abw. Skontokonto",
];

/** A quoted text field, shortened to `max`; empty text stays unquoted. */
function text(value: string, max: number): string {
  const trimmed = value.replace(/\s+/g, " ").trim();
  // The file is a .csv: text a spreadsheet would read as a formula gets "'"
  // in front, as in `csv()`, should someone open it instead of importing it.
  const clean = /^[=+@-]/.test(trimmed)
    ? `'${trimmed.slice(0, max - 1)}`
    : trimmed.slice(0, max);
  return clean ? `"${clean.replaceAll('"', '""')}"` : "";
}

/** The fiscal year containing `date`, as its first and last day. */
export function fiscalYear(
  date: string,
  startMonth: number,
): { start: string; end: string } {
  const [year = 0, month = 1] = date.split("-").map(Number);
  const startYear = month >= startMonth ? year : year - 1;
  const start = `${startYear}-${String(startMonth).padStart(2, "0")}-01`;
  // The fiscal year ends with the month before the next one starts.
  const end = lastDayOfMonthISO(addMonthsISO(start, 11));
  return { start, end };
}

/**
 * A ledger account as DATEV takes it: numeric, with as many digits as the
 * configured account number length (Sachkontenlänge), or one more for a
 * personal account (a creditor as the payable account).
 */
function accountNumber(
  account: string,
  label: string,
  lengths: number[],
): string {
  if (!/^\d{1,9}$/.test(account))
    throw new ReportError(
      `DATEV needs a numeric ${label} of up to 9 digits; change it under Settings → Finance.`,
    );
  if (!lengths.includes(account.length))
    throw new ReportError(
      `The ${label} needs ${lengths.join(" or ")} digits for DATEV, matching the account number length; change it under Settings → Finance.`,
    );
  return account;
}

export function datev(
  report: ExpenseReport,
  finance: FinanceContext,
): { bytes: Uint8Array<ArrayBuffer>; from: string; to: string } {
  const { settings } = finance;
  if (!settings.datevConsultant || !settings.datevClient)
    throw new ReportError(
      "Enter the DATEV consultant and client numbers under Settings → Finance first.",
    );
  const length = settings.accountLength;
  const {
    accounts: { expense: expenseAccount, payable: payableAccount },
    lines,
    repayments,
  } = bookkeeping(report, finance, (accounts) => ({
    expense: accountNumber(accounts.expense, "expense account", [length]),
    payable: accountNumber(accounts.payable, "payable account", [
      length,
      length + 1,
    ]),
  }));
  const currencies = [
    ...new Set([...lines, ...repayments].map((line) => line.currency)),
  ];
  if (currencies.length > 1)
    throw new ReportError(
      `A DATEV batch holds one currency, but these expenses are in ${currencies.join(", ")}. Export each currency separately or convert them first.`,
    );
  // `bookkeeping` throws when there are no lines, so there is one currency.
  const [currency = ""] = currencies;
  const { from, to } = dateRange(report, [...lines, ...repayments]);
  const year = fiscalYear(from, settings.fiscalYearStartMonth);
  if (to > year.end)
    throw new ReportError(
      `A DATEV batch covers one fiscal year (${year.start} to ${year.end}); shorten the period.`,
    );

  const created = report.generatedAt
    .toISOString()
    .replace(/[-:TZ.]/g, "")
    .slice(0, 17);
  const header = [
    text("EXTF", 4),
    "700",
    "21",
    text("Buchungsstapel", 14),
    "13",
    created,
    "", // Importiert
    "", // Herkunft
    text("Maintenance planner", 25),
    "", // Importiert von
    String(settings.datevConsultant),
    String(settings.datevClient),
    compact(year.start),
    String(settings.accountLength),
    compact(from),
    compact(to),
    text(`Spesen ${compact(from)}-${compact(to)}`, 30),
    "", // Diktatkürzel
    "1", // Buchungstyp: Finanzbuchhaltung
    "", // Rechnungslegungszweck
    "0", // Festschreibung: no
    text(currency, 3),
  ];
  while (header.length < HEADER_FIELDS) header.push("");

  // An expense debits (S) the expense account; money owed back credits (H) it.
  const posting = (
    entry: { date: string; amountCents: number; currency: string },
    side: "S" | "H",
    document: string,
    description: string,
  ) => {
    const [, month, day] = entry.date.split("-");
    const row = [
      centsToDecimal(entry.amountCents, ","),
      text(side, 1),
      text(entry.currency, 3),
      "",
      "",
      "",
      expenseAccount,
      payableAccount,
      "",
      `${day}${month}`,
      text(documentNumber(document), 36),
      "",
      "",
      text(description, 60),
    ];
    while (row.length < BOOKING_COLUMNS) row.push("");
    return row.join(";");
  };
  const rows = [
    ...lines.map((line) =>
      posting(line, "S", line.id, `${line.member}: ${line.comment}`),
    ),
    ...repayments.map((repayment) =>
      posting(
        repayment,
        "H",
        repayment.id,
        `Owed back ${repayment.member}: ${repayment.reason}`,
      ),
    ),
  ];

  const content = `${[header.join(";"), columnNames.join(";"), ...rows].join("\r\n")}\r\n`;
  return { bytes: encodeCp1252(content), from, to };
}
