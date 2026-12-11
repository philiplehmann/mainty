/** Quote every field and neutralize spreadsheet formulas in user-provided text. */
export function csv(rows: (string | number)[][]): string {
  return (
    "\uFEFF" +
    rows
      .map((row) =>
        row
          .map((value) => {
            const text = String(value);
            const safe =
              typeof value === "string" && /^[\s]*[=+@-]/.test(text)
                ? `'${text}`
                : text;
            return `"${safe.replaceAll('"', '""')}"`;
          })
          .join(","),
      )
      .join("\r\n") +
    "\r\n"
  );
}

export function downloadCsv(name: string, rows: (string | number)[][]): void {
  downloadBlob(name, new Blob([csv(rows)], { type: "text/csv;charset=utf-8" }));
}

/** Saves a file the browser already holds. */
export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
