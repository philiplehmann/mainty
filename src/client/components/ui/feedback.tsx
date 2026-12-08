import type { ReactNode } from "react";
import { cx } from "./cx";

export type Tone = "neutral" | "green" | "amber" | "red" | "blue" | "violet";

const badgeTones: Record<Tone, string> = {
  neutral: "bg-stone-100 text-stone-600",
  green: "bg-emerald-50 text-emerald-800",
  amber: "bg-amber-50 text-amber-800",
  red: "bg-red-50 text-red-700",
  blue: "bg-blue-50 text-blue-800",
  violet: "bg-violet-50 text-violet-800",
};

/** A short status or category label. */
export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <span
      className={cx(
        "inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold",
        badgeTones[tone],
      )}
    >
      {children}
    </span>
  );
}

/** A number that needs attention, e.g. open requests in the navigation. */
export function CountBadge({ count, label }: { count: number; label: string }) {
  if (!count) return null;
  return (
    <span
      title={`${count} ${label}`}
      className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold leading-none text-amber-950"
    >
      {count}
    </span>
  );
}

const noticeTones = {
  info: "bg-stone-50 text-stone-600",
  warning: "bg-amber-50 text-amber-900",
  danger: "bg-red-50 text-red-800",
};

/** A highlighted sentence inside a form or panel. */
export function Notice({
  tone = "info",
  children,
}: {
  tone?: keyof typeof noticeTones;
  children: ReactNode;
}) {
  return (
    <p
      className={cx(
        "col-span-full m-0 rounded-lg px-3 py-2 text-[11px] leading-5",
        noticeTones[tone],
      )}
    >
      {children}
    </p>
  );
}

/** The confirmation or error shown after an action. */
export function Toast({
  message,
  error,
}: {
  message: string;
  error?: boolean;
}) {
  return (
    <div
      role="status"
      className={cx(
        "fixed bottom-5 right-5 z-[60] max-w-[min(420px,calc(100vw-2rem))] rounded-xl border px-4 py-3 text-sm font-semibold shadow-xl",
        error
          ? "border-red-200 bg-red-50 text-red-800"
          : "border-emerald-200 bg-emerald-50 text-emerald-900",
      )}
    >
      {message}
    </div>
  );
}

const avatarSizes = {
  sm: "h-7 w-7 rounded-full text-[9px]",
  md: "h-10 w-10 rounded-xl text-sm",
  lg: "h-14 w-14 rounded-2xl text-lg",
};

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/** A person's initials in a colored square or circle. */
const avatarTones = {
  green: "bg-emerald-100 text-emerald-800",
  amber: "bg-amber-100 text-amber-800",
  blue: "bg-blue-100 text-blue-800",
  muted: "bg-stone-200 text-stone-500",
};

export function Avatar({
  name,
  size = "md",
  tone = "green",
  className,
}: {
  name: string;
  size?: keyof typeof avatarSizes;
  tone?: keyof typeof avatarTones;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cx(
        "grid shrink-0 place-items-center font-bold",
        avatarSizes[size],
        avatarTones[tone],
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

const dotColors = {
  green: "bg-emerald-500",
  amber: "bg-amber-500",
  red: "bg-red-400",
  blue: "bg-blue-500",
};

/** Explains the colors used in a view. */
export function Legend({
  items,
}: {
  items: { label: string; color: keyof typeof dotColors }[];
}) {
  return (
    <ul className="m-0 flex flex-wrap gap-3 p-0 text-[10px] text-stone-500">
      {items.map((item) => (
        <li key={item.label} className="flex list-none items-center gap-1.5">
          <i className={cx("h-2 w-2 rounded-full", dotColors[item.color])} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}
