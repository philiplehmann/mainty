import type { ReactNode } from "react";
import { cx } from "./cx";

/** A compact table with a caption and column headers. */
export function Table({
  caption,
  headers,
  children,
  minWidth = 0,
}: {
  caption?: ReactNode;
  headers: ReactNode[];
  children: ReactNode;
  minWidth?: number;
}) {
  return (
    <div className="overflow-x-auto">
      <table
        className="w-full text-left text-xs"
        style={minWidth ? { minWidth } : undefined}
      >
        {caption && (
          <caption className="mb-2 text-left text-[11px] font-bold uppercase tracking-[.12em] text-stone-500">
            {caption}
          </caption>
        )}
        <thead className="text-[10px] uppercase tracking-wide text-stone-400">
          <tr>
            {headers.map((header, index) => (
              <th
                // Headers are static per table.
                // biome-ignore lint/suspicious/noArrayIndexKey: fixed column order
                key={index}
                className="py-2 pr-3 font-semibold"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <tr className="border-t border-stone-100 align-top">{children}</tr>;
}

export function Cell({
  children,
  tone,
  strong = false,
}: {
  children: ReactNode;
  tone?: "muted" | "positive" | "negative";
  strong?: boolean;
}) {
  return (
    <td
      className={cx(
        "py-2 pr-3",
        strong && "font-semibold",
        tone === "muted" && "text-stone-500",
        tone === "positive" && "text-emerald-700",
        tone === "negative" && "text-red-700",
        !tone && strong && "text-slate-700",
      )}
    >
      {children}
    </td>
  );
}
