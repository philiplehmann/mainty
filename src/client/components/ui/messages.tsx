import type { ReactNode } from "react";
import { cx } from "./cx";

/** A conversation, oldest first. */
export function MessageList({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <ol aria-label={label} className="m-0 grid gap-2 p-0">
      {children}
    </ol>
  );
}

/** One message; the viewer's own messages sit on the right. */
export function MessageBubble({
  author,
  at,
  mine = false,
  children,
}: {
  author: string;
  /** ISO timestamp. */
  at: string;
  mine?: boolean;
  children: ReactNode;
}) {
  return (
    <li
      className={cx(
        "list-none rounded-lg px-3 py-2 text-xs leading-5",
        mine
          ? "ml-8 bg-emerald-50 text-emerald-950"
          : "mr-8 bg-stone-100 text-slate-700",
      )}
    >
      <div className="mb-0.5 flex justify-between gap-2 text-[10px] text-stone-500">
        <strong className="font-semibold">{mine ? "You" : author}</strong>
        <time dateTime={at}>
          {new Date(at).toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </div>
      <p className="m-0 whitespace-pre-wrap">{children}</p>
    </li>
  );
}
