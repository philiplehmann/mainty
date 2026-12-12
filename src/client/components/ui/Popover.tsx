import { type ReactNode, useEffect, useId, useRef } from "react";
import { cx } from "./cx";

/**
 * A panel that drops down from a header button, e.g. notifications. A click
 * outside, Escape or the button close it.
 */
export function Popover({
  open,
  onOpenChange,
  trigger,
  label,
  children,
  testId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The button's content; the button itself is rendered here. */
  trigger: ReactNode;
  /** Accessible name for the button and the panel. */
  label: string;
  children: ReactNode;
  /** The button's `data-testid`; the panel gets `<testId>-panel`. */
  testId?: string;
}) {
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node))
        onOpenChangeRef.current(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChangeRef.current(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        data-testid={testId}
        onClick={() => onOpenChange(!open)}
        className={cx(
          "relative grid h-8 w-8 place-items-center rounded-lg border border-stone-200 bg-white text-stone-600 transition hover:border-emerald-200 hover:text-emerald-700",
          open && "border-emerald-300 text-emerald-700",
        )}
      >
        {trigger}
      </button>
      {open && (
        <section
          id={panelId}
          aria-label={label}
          data-testid={testId && `${testId}-panel`}
          className="absolute right-0 top-full z-40 mt-2 max-h-[min(560px,80vh)] w-[380px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-stone-200 bg-white shadow-2xl"
        >
          {children}
        </section>
      )}
    </div>
  );
}
