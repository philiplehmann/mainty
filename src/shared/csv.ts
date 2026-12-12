/**
 * RFC 4180 CSV with a UTF-8 BOM so spreadsheets detect the encoding. Every
 * field is quoted, and text a spreadsheet would read as a formula is prefixed
 * with "'".
 */
export function csv(rows: readonly (readonly (string | number)[])[]): string {
  const quote = (value: string | number) => {
    const text = String(value);
    const safe =
      typeof value === "string" && /^\s*[=+@-]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  return `﻿${rows.map((row) => row.map(quote).join(",")).join("\r\n")}\r\n`;
}
