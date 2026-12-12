/**
 * A minimal PDF 1.4 writer for tabular reports. It uses the standard Helvetica
 * fonts (no embedding) with WinAnsiEncoding, which covers Western European
 * text including the euro sign; other characters print as "?".
 */

import { QUESTION_MARK, winAnsi } from "./cp1252";

/** A4 landscape, in points. */
export const PAGE = { width: 842, height: 595 } as const;

export interface TextItem {
  x: number;
  /** Baseline, measured from the top of the page. */
  y: number;
  text: string;
  size: number;
  bold?: boolean;
  /** `x` is the right edge for right-aligned text. */
  align?: "left" | "right";
  /** 0 (black) to 1 (white). */
  gray?: number;
}

interface LineItem {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width?: number;
  gray?: number;
}

interface RectItem {
  x: number;
  y: number;
  width: number;
  height: number;
  gray: number;
}

export interface Page {
  texts: TextItem[];
  lines: LineItem[];
  rects: RectItem[];
}

// Advance widths (1/1000 em) of ASCII 32–126 from the Adobe core font metrics.
// biome-ignore format: a table
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
// biome-ignore format: a table
const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/** Widths for non-ASCII characters that aren't an accented letter. */
const EXTRA_WIDTHS: Record<string, number> = {
  "€": 556,
  "…": 1000,
  "—": 1000,
  "–": 556,
  "•": 350,
  "‘": 222,
  "’": 222,
  "‚": 222,
  "“": 333,
  "”": 333,
  "„": 333,
  "™": 1000,
  "‰": 1000,
  ß: 556,
  Æ: 1000,
  æ: 889,
  Œ: 1000,
  œ: 944,
  "°": 400,
  "«": 556,
  "»": 556,
  "§": 556,
  "£": 556,
  "¥": 556,
  "©": 737,
  "®": 737,
  "·": 278,
  "×": 584,
  "÷": 584,
  " ": 278,
};

/** The width of a printable ASCII character, undefined for anything else. */
function asciiWidth(
  table: readonly number[],
  char: string | undefined,
): number | undefined {
  const code = char?.charCodeAt(0) ?? -1;
  return code >= 32 && code <= 126 ? table[code - 32] : undefined;
}

function charWidth(char: string, bold: boolean): number {
  const table = bold ? HELVETICA_BOLD : HELVETICA;
  return (
    asciiWidth(table, char) ??
    EXTRA_WIDTHS[char] ??
    // Accented letters are as wide as their base letter ("ä" like "a").
    asciiWidth(table, char.normalize("NFD")[0]) ??
    // Anything else prints as "?" or a digit-wide glyph.
    (winAnsi(char) === QUESTION_MARK ? asciiWidth(table, "?") : undefined) ??
    556
  );
}

/** Characters the fonts can't show become "?"; line breaks become spaces. */
function printable(text: string): string {
  return [...text.replace(/\s+/g, " ")]
    .map((char) => (winAnsi(char) === QUESTION_MARK ? "?" : char))
    .join("");
}

export function textWidth(text: string, size: number, bold = false): number {
  let units = 0;
  for (const char of printable(text)) units += charWidth(char, bold);
  return (units * size) / 1000;
}

/** Shortens text with "…" to fit `width`. */
export function fit(
  text: string,
  width: number,
  size: number,
  bold = false,
): string {
  const clean = printable(text);
  if (textWidth(clean, size, bold) <= width) return clean;
  const chars = [...clean];
  while (chars.length && textWidth(`${chars.join("")}…`, size, bold) > width)
    chars.pop();
  return `${chars.join("").trimEnd()}…`;
}

/** Breaks text into lines of at most `width`, ending with "…" past `maxLines`. */
export function wrap(
  text: string,
  width: number,
  size: number,
  bold = false,
  maxLines = Number.POSITIVE_INFINITY,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of printable(text).split(" ").filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (textWidth(next, size, bold) <= width) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    // A single word wider than the column is cut.
    while (textWidth(line, size, bold) > width) {
      const chars = [...line];
      let cut = chars.length - 1;
      while (
        cut > 1 &&
        textWidth(chars.slice(0, cut).join(""), size, bold) > width
      )
        cut--;
      lines.push(chars.slice(0, cut).join(""));
      line = chars.slice(cut).join("");
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines.length ? lines : [""];
  // The next word didn't fit on the last kept line, so this always shortens.
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = fit(
    `${kept[maxLines - 1]} ${lines[maxLines]}`,
    width,
    size,
    bold,
  );
  return kept;
}

/** A PDF hex string in WinAnsi bytes. */
function pdfString(text: string): string {
  let hex = "";
  for (const char of printable(text))
    hex += winAnsi(char).toString(16).padStart(2, "0");
  return `<${hex}>`;
}

const num = (value: number) => Number(value.toFixed(2)).toString();

function contentStream(page: Page): string {
  const ops: string[] = [];
  for (const rect of page.rects)
    ops.push(
      `${num(rect.gray)} g ${num(rect.x)} ${num(PAGE.height - rect.y - rect.height)} ${num(rect.width)} ${num(rect.height)} re f`,
    );
  for (const line of page.lines)
    ops.push(
      `${num(line.gray ?? 0)} G ${num(line.width ?? 0.5)} w ${num(line.x1)} ${num(PAGE.height - line.y1)} m ${num(line.x2)} ${num(PAGE.height - line.y2)} l S`,
    );
  for (const item of page.texts) {
    const x =
      item.align === "right"
        ? item.x - textWidth(item.text, item.size, item.bold)
        : item.x;
    ops.push(
      `BT ${num(item.gray ?? 0)} g /${item.bold ? "F2" : "F1"} ${num(item.size)} Tf ${num(x)} ${num(PAGE.height - item.y)} Td ${pdfString(item.text)} Tj ET`,
    );
  }
  return ops.join("\n");
}

/** Text in the document information dictionary, as a UTF-16BE hex string. */
function infoString(text: string): string {
  let hex = "FEFF";
  for (let i = 0; i < text.length; i++)
    hex += text.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return `<${hex}>`;
}

export function pdf(
  pages: Page[],
  info: { title: string },
): Uint8Array<ArrayBuffer> {
  // 1 catalog, 2 page tree, 3–4 fonts, 5 info, then a page and its content per page.
  const objects: string[] = [];
  const pageId = (index: number) => 6 + index * 2;
  const pageIds = pages.map((_, i) => pageId(i));
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objects[3] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objects[4] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  objects[5] = `<< /Title ${infoString(info.title)} /Producer (Maintenance planner) >>`;
  pages.forEach((page, i) => {
    const id = pageId(i);
    const stream = contentStream(page);
    objects[id] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${id + 1} 0 R >>`;
    objects[id + 1] =
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });

  // Everything above is ASCII, so string length equals byte length.
  let body = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = body.length;
    body += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = body.length;
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++)
    body += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // The binary marker comment is the only non-ASCII; write it as Latin-1 bytes.
  return Uint8Array.from(body, (char) => char.charCodeAt(0));
}
