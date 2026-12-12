/**
 * ISO 20022 "Customer Credit Transfer Initiation" (pain.001.001.09) per the
 * Swiss Payment Standards (SPS 2026, valid from 14 November 2026): one
 * transfer per person and currency for their approved expenses.
 */
import { isSwissIban, swissIid } from "../../shared/iban";
import type { PaymentDetails } from "../../shared/types";
import {
  amount,
  type ExpenseReport,
  type FinanceContext,
  ReportError,
  type ReportLine,
  xmlText,
} from "./common";

/** SPS payment types: domestic, SEPA, cross-border/foreign currency. */
type PaymentType = "D" | "S" | "X";

interface Transfer {
  type: PaymentType;
  currency: string;
  name: string;
  payee: PaymentDetails;
  cents: number;
  lines: ReportLine[];
  /** Owed back by the payee and subtracted from this transfer, in cents. */
  offsetCents: number;
}

function isAllowed(code: number): boolean {
  return (
    (code >= 0x20 && code <= 0x7e) ||
    (code >= 0xa0 && code <= 0x17f) ||
    (code >= 0x218 && code <= 0x21b) ||
    code === 0x20ac
  );
}

/**
 * Text in the SPS character set (Basic Latin, Latin-1, Latin Extended-A, Ș ș Ț ț
 * and €): other letters lose their accents and anything else is dropped.
 * Never empty, since SPS forbids empty elements.
 */
export function spsText(text: string, max: number): string {
  const kept = [...text]
    .map((char) => {
      if (isAllowed(char.codePointAt(0) ?? 0)) return char;
      const base = char.normalize("NFD")[0] ?? "";
      return isAllowed(base.codePointAt(0) ?? 0) ? base : " ";
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return [...kept].slice(0, max).join("").trim() || ".";
}

/**
 * Reference elements allow only A–Z, a–z, 0–9, space and '()+,-./:? and must
 * not start with a space or "/", end with "/" or contain "//".
 */
function reference(text: string): string {
  return text
    .replace(/[^A-Za-z0-9 '()+,\-./:?]/g, "")
    .replace(/\/{2,}/g, "/")
    .replace(/^[ /]+|\/+$/g, "")
    .slice(0, 35);
}

function paymentType(currency: string, payee: PaymentDetails): PaymentType {
  if (currency === "EUR") return "S";
  if (currency === "CHF" && isSwissIban(payee.iban)) return "D";
  return "X";
}

/** "<Tag>text</Tag>", or nothing for empty text (SPS forbids empty elements). */
function element(tag: string, text: string | null | undefined): string {
  return text ? `<${tag}>${xmlText(text)}</${tag}>` : "";
}

function postalAddress(payee: PaymentDetails): string {
  return [
    "<PstlAdr>",
    element("StrtNm", payee.street && spsText(payee.street, 70)),
    element("PstCd", payee.postalCode && spsText(payee.postalCode, 16)),
    element("TwnNm", spsText(payee.town, 35)),
    element("Ctry", payee.country),
    "</PstlAdr>",
  ].join("");
}

function remittance(transfer: Transfer): string {
  const dates = transfer.lines.map((line) => line.date).sort();
  const period =
    dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} to ${dates.at(-1)}`;
  const offset = transfer.offsetCents
    ? ` less ${amount(transfer.offsetCents)} owed back`
    : "";
  return `Expenses ${period} (${transfer.lines.length})${offset}`;
}

export function pain001(
  report: ExpenseReport,
  finance: FinanceContext,
): { xml: string; messageId: string } {
  const { settings, payees } = finance;
  if (!settings.iban)
    throw new ReportError(
      "Add the organization's IBAN under Settings → Finance first.",
    );
  const iid = swissIid(settings.iban);
  if (!settings.bic && !iid)
    throw new ReportError(
      "Add the BIC of the organization's bank under Settings → Finance: it is needed for accounts outside Switzerland and Liechtenstein.",
    );
  const lines = report.lines.filter((line) => line.status === "approved");
  if (!lines.length)
    throw new ReportError(
      "There are no approved expenses to pay in this period.",
    );

  const missing = new Set<string>();
  const needBic = new Set<string>();
  const transfers = new Map<string, Transfer>();
  for (const line of lines) {
    const payee = payees.get(line.memberId);
    if (!payee) {
      missing.add(line.member);
      continue;
    }
    const type = paymentType(line.currency, payee);
    // Cross-border transfers need the payee's bank unless the IBAN names it.
    if (type === "X" && !isSwissIban(payee.iban) && !payee.bic)
      needBic.add(line.member);
    const key = `${line.memberId}|${line.currency}`;
    const transfer = transfers.get(key) ?? {
      type,
      currency: line.currency,
      name: line.member,
      payee,
      cents: 0,
      lines: [],
      offsetCents: 0,
    };
    transfer.cents += line.amountCents;
    transfer.lines.push(line);
    transfers.set(key, transfer);
  }
  if (missing.size)
    throw new ReportError(
      `Add bank details for ${[...missing].join(", ")} on their member page first.`,
    );
  if (needBic.size)
    throw new ReportError(
      `Add the BIC of the bank of ${[...needBic].join(", ")}: it is needed for transfers abroad in this currency.`,
    );
  // What someone owes back on earlier reimbursements is kept from their
  // transfer in the same currency; nothing is sent when it covers it all.
  for (const [key, transfer] of transfers) {
    const owed = finance.owedBack?.get(key) ?? 0;
    transfer.offsetCents = Math.min(owed, transfer.cents);
    transfer.cents -= transfer.offsetCents;
    if (transfer.cents <= 0) transfers.delete(key);
  }
  if (!transfers.size)
    throw new ReportError(
      "There is nothing to pay: what people owe back covers their approved expenses.",
    );

  // One payment group per payment type and currency (SPS requires a separate
  // group per currency).
  const groups = new Map<
    string,
    { type: PaymentType; currency: string; transfers: Transfer[] }
  >();
  for (const transfer of [...transfers.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const { type, currency } = transfer;
    const key = `${type}|${currency}`;
    const group = groups.get(key);
    if (group) group.transfers.push(transfer);
    else groups.set(key, { type, currency, transfers: [transfer] });
  }

  const at = report.generatedAt;
  const stamp = at.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const messageId = reference(
    `EXP-${stamp}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
  );
  const total = [...transfers.values()].reduce((sum, t) => sum + t.cents, 0);
  const debtorName = spsText(report.organization, 70);
  const debtorAgent = settings.bic
    ? `<BICFI>${settings.bic}</BICFI>`
    : `<ClrSysMmbId><ClrSysId><Cd>CHBCC</Cd></ClrSysId><MmbId>${iid}</MmbId></ClrSysMmbId>`;

  const paymentGroups = [...groups.values()].map((group, g) => {
    const { type, currency, transfers: members } = group;
    const groupId = `${messageId}-${g + 1}`;
    const groupCents = members.reduce((sum, t) => sum + t.cents, 0);
    const transactions = members.map((transfer, t) => {
      const name = spsText(transfer.name, type === "S" ? 70 : 140);
      const creditorAgent =
        transfer.payee.bic && (type === "X" || type === "S")
          ? `<CdtrAgt><FinInstnId><BICFI>${transfer.payee.bic}</BICFI></FinInstnId></CdtrAgt>`
          : "";
      return [
        "<CdtTrfTxInf>",
        "<PmtId>",
        element("InstrId", `${g + 1}-${t + 1}`),
        element("EndToEndId", reference(`${groupId}-${t + 1}`)),
        "</PmtId>",
        `<Amt><InstdAmt Ccy="${currency}">${amount(transfer.cents)}</InstdAmt></Amt>`,
        creditorAgent,
        `<Cdtr>${element("Nm", name)}${postalAddress(transfer.payee)}</Cdtr>`,
        `<CdtrAcct><Id><IBAN>${transfer.payee.iban}</IBAN></Id></CdtrAcct>`,
        `<RmtInf>${element("Ustrd", spsText(remittance(transfer), 140))}</RmtInf>`,
        "</CdtTrfTxInf>",
      ].join("");
    });
    return [
      "<PmtInf>",
      element("PmtInfId", groupId),
      "<PmtMtd>TRF</PmtMtd>",
      "<BtchBookg>true</BtchBookg>",
      `<NbOfTxs>${members.length}</NbOfTxs>`,
      `<CtrlSum>${amount(groupCents)}</CtrlSum>`,
      type === "S" ? "<PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl></PmtTpInf>" : "",
      `<ReqdExctnDt><Dt>${finance.executionDate}</Dt></ReqdExctnDt>`,
      `<Dbtr>${element("Nm", debtorName)}</Dbtr>`,
      `<DbtrAcct><Id><IBAN>${settings.iban}</IBAN></Id></DbtrAcct>`,
      `<DbtrAgt><FinInstnId>${debtorAgent}</FinInstnId></DbtrAgt>`,
      type === "S" ? "<ChrgBr>SLEV</ChrgBr>" : "",
      ...transactions,
      "</PmtInf>",
    ].join("");
  });

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09 pain.001.001.09.ch.03.xsd">',
    "<CstmrCdtTrfInitn>",
    "<GrpHdr>",
    element("MsgId", messageId),
    `<CreDtTm>${at.toISOString().slice(0, 19)}</CreDtTm>`,
    `<NbOfTxs>${transfers.size}</NbOfTxs>`,
    `<CtrlSum>${amount(total)}</CtrlSum>`,
    "<InitgPty>",
    element("Nm", debtorName),
    "<CtctDtls><Othr><ChanlTp>NAME</ChanlTp><Id>Maintenance planner</Id></Othr></CtctDtls>",
    "</InitgPty>",
    "</GrpHdr>",
    ...paymentGroups,
    "</CstmrCdtTrfInitn>",
    "</Document>",
    "",
  ].join("\n");
  return { xml, messageId };
}
