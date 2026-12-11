import { xmlText as xml } from "./common";
import { zip } from "./zip";

/** Number formats a cell can use; dates are stored as Excel serial numbers. */
type CellFormat = "amount" | "date";

export type Cell =
  | null
  | string
  | number
  | { date: string }
  | { amount: number }
  /** A formula with its current result, shown until the sheet recalculates. */
  | { formula: string; value: number; format?: CellFormat };

export interface Row {
  cells: Cell[];
  bold?: boolean;
}

export interface Sheet {
  /** Up to 31 characters, without `[]:*?/\`. */
  name: string;
  /** Column widths in characters. */
  widths: number[];
  rows: Row[];
  /** Rows (header included) of a table at the top: freezes and filters its header. */
  tableRows?: number;
}

export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/** "2026-03-01" → days since 1899-12-30, as Excel stores dates. */
export function excelDate(iso: string): number {
  const [year, month, day] = iso.split("-").map(Number);
  return (Date.UTC(year, month - 1, day) - EXCEL_EPOCH) / 86_400_000;
}

// cellXfs: [general, date, amount] × [regular, bold].
const formats: (CellFormat | undefined)[] = [undefined, "date", "amount"];
function styleIndex(format: CellFormat | undefined, bold: boolean): number {
  return formats.indexOf(format) * 2 + (bold ? 1 : 0);
}

function cellXml(cell: Cell, ref: string, bold: boolean): string {
  if (cell === null || cell === "")
    return bold ? `<c r="${ref}" s="${styleIndex(undefined, true)}"/>` : "";
  if (typeof cell === "string")
    return `<c r="${ref}" s="${styleIndex(undefined, bold)}" t="inlineStr"><is><t xml:space="preserve">${xml(cell)}</t></is></c>`;
  if (typeof cell === "number")
    return `<c r="${ref}" s="${styleIndex(undefined, bold)}"><v>${cell}</v></c>`;
  if ("date" in cell)
    return `<c r="${ref}" s="${styleIndex("date", bold)}"><v>${excelDate(cell.date)}</v></c>`;
  if ("amount" in cell)
    return `<c r="${ref}" s="${styleIndex("amount", bold)}"><v>${cell.amount}</v></c>`;
  return `<c r="${ref}" s="${styleIndex(cell.format, bold)}"><f>${xml(cell.formula)}</f><v>${cell.value}</v></c>`;
}

function sheetXml(sheet: Sheet): string {
  const width = Math.max(1, sheet.widths.length);
  const lastColumn = columnName(width - 1);
  const rows = sheet.rows
    .map(
      (row, r) =>
        `<row r="${r + 1}">${row.cells
          .map((cell, c) =>
            cellXml(cell, `${columnName(c)}${r + 1}`, Boolean(row.bold)),
          )
          .join("")}</row>`,
    )
    .join("");
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    `<dimension ref="A1:${lastColumn}${Math.max(1, sheet.rows.length)}"/>`,
    sheet.tableRows
      ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
      : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>',
    '<sheetFormatPr defaultRowHeight="15"/>',
    `<cols>${sheet.widths
      .map(
        (w, i) =>
          `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`,
      )
      .join("")}</cols>`,
    `<sheetData>${rows}</sheetData>`,
    sheet.tableRows
      ? `<autoFilter ref="A1:${lastColumn}${sheet.tableRows}"/>`
      : "",
    '<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>',
    '<pageSetup orientation="landscape" fitToHeight="0"/>',
    "</worksheet>",
  ].join("");
}

const stylesXml = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>',
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>',
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>',
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>',
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
  '<cellXfs count="6">',
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>',
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>',
  '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>',
  '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>',
  '<xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>',
  "</cellXfs>",
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
  "</styleSheet>",
].join("");

/** An Office Open XML workbook (.xlsx). */
export function xlsx(sheets: Sheet[], title: string): Uint8Array<ArrayBuffer> {
  const definedNames = sheets
    .map((sheet, index) =>
      sheet.tableRows
        ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">'${xml(sheet.name)}'!$A$1:$${columnName(sheet.widths.length - 1)}$${sheet.tableRows}</definedName>`
        : "",
    )
    .join("");
  return zip([
    {
      name: "[Content_Types].xml",
      data: [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
        '<Default Extension="xml" ContentType="application/xml"/>',
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
        ...sheets.map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        ),
        "</Types>",
      ].join(""),
    },
    {
      name: "_rels/.rels",
      data: [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>',
        "</Relationships>",
      ].join(""),
    },
    {
      name: "docProps/core.xml",
      data: [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">',
        `<dc:title>${xml(title)}</dc:title>`,
        "</cp:coreProperties>",
      ].join(""),
    },
    {
      name: "xl/workbook.xml",
      data: [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
        `<sheets>${sheets
          .map(
            (sheet, i) =>
              `<sheet name="${xml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
          )
          .join("")}</sheets>`,
        definedNames ? `<definedNames>${definedNames}</definedNames>` : "",
        '<calcPr calcId="0" fullCalcOnLoad="1"/>',
        "</workbook>",
      ].join(""),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
        ...sheets.map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        ),
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
        "</Relationships>",
      ].join(""),
    },
    { name: "xl/styles.xml", data: stylesXml },
    ...sheets.map((sheet, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: sheetXml(sheet),
    })),
  ]);
}
