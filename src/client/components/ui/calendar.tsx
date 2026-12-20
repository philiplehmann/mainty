import type { ReactNode } from "react";
import { IconButton } from "./Button";
import { cx } from "./cx";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "‹ June 2027 ›": steps through months or weeks. */
export function PeriodSwitcher({
  label,
  hint,
  unit = "month",
  onPrevious,
  onNext,
  testId = "period",
}: {
  label: string;
  hint?: string;
  unit?: "month" | "week" | "year";
  onPrevious: () => void;
  onNext: () => void;
  /** Prefix of the `data-testid`s: `<testId>-previous`, `-label`, `-next`. */
  testId?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <IconButton
        icon="left"
        label={`Previous ${unit}`}
        onClick={onPrevious}
        testId={`${testId}-previous`}
      />
      <div className="min-w-36 text-center">
        <strong
          aria-live="polite"
          data-testid={`${testId}-label`}
          className="block text-xs font-bold text-slate-700"
        >
          {label}
        </strong>
        {hint && <span className="text-[10px] text-stone-500">{hint}</span>}
      </div>
      <IconButton
        icon="right"
        label={`Next ${unit}`}
        onClick={onNext}
        testId={`${testId}-next`}
      />
    </div>
  );
}

/** Seven columns, Monday first, with the weekday names on top. */
export function CalendarGrid({
  children,
  dense = false,
  onMouseLeave,
}: {
  children: ReactNode;
  dense?: boolean;
  onMouseLeave?: () => void;
}) {
  return (
    <div
      className={cx("grid grid-cols-7", dense ? "gap-0.5" : "gap-1")}
      onMouseLeave={onMouseLeave}
    >
      {weekdays.map((label) => (
        <div
          key={label}
          aria-hidden
          className="text-center text-[9px] font-bold uppercase tracking-[.08em] text-stone-400"
        >
          {label}
        </div>
      ))}
      {children}
    </div>
  );
}
