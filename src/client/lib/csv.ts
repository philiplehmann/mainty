import { csv } from "../../shared/csv";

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
