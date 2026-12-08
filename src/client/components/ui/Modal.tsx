import { type ReactNode, useEffect, useId } from "react";
import { cx } from "./cx";
import { Icon } from "./Icon";

/** A dialog over the page; closes on Escape or a click outside. */
export function Modal({
  children,
  title,
  eyebrow,
  description,
  onClose,
  wide = false,
}: {
  children: ReactNode;
  title: string;
  eyebrow: string;
  description: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const titleId = useId();
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [onClose]);

  return (
    <div
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4 backdrop-blur-[2px]"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cx(
          "max-h-[90vh] w-full overflow-y-auto rounded-2xl border border-stone-200 bg-white shadow-2xl",
          wide ? "max-w-3xl" : "max-w-xl",
        )}
      >
        <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-stone-100 bg-white px-5 py-4">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[.12em] text-emerald-700">
              {eyebrow}
            </div>
            <h2
              id={titleId}
              className="mt-1 text-lg font-bold tracking-tight text-slate-800"
            >
              {title}
            </h2>
            <p className="mb-0 mt-1 text-xs leading-5 text-stone-500">
              {description}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-stone-200 text-stone-500 hover:bg-stone-50"
          >
            <Icon name="close" size={15} />
          </button>
        </header>
        <div className="p-5">{children}</div>
      </section>
    </div>
  );
}
