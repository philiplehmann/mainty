import { useBlocker } from "@tanstack/react-router";
import { type ReactNode, useCallback, useEffect, useId, useRef } from "react";
import { controlValues, DISCARD_CHANGES_MESSAGE } from "../../lib/unsaved";
import { cx } from "./cx";
import { Icon } from "./Icon";

/** Fired on `window` when a dialog opens. */
export const DIALOG_OPENED = "planner:dialog-opened";

/**
 * A dialog over the page. Escape, a click outside, the close button and the
 * browser's Back button close it; when something was typed into it, it asks
 * first. Leaving the page while it has edits asks too.
 */
export function Modal({
  children,
  title,
  eyebrow,
  description,
  onClose,
  dirty,
  wide = false,
  testId,
}: {
  children: ReactNode;
  title: string;
  eyebrow: string;
  description: ReactNode;
  onClose: () => void;
  /**
   * Whether the dialog holds unsaved edits. Without it, any typing or choice
   * inside the dialog counts as an edit.
   */
  dirty?: boolean;
  wide?: boolean;
  /** The dialog's `data-testid`; its close button gets `<testId>-close`. */
  testId?: string;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  /** The field values when the dialog opened, to tell real edits apart. */
  const initial = useRef<string | null>(null);
  const edited = useRef(false);
  const isDirty = useRef<() => boolean>(() => false);
  isDirty.current = () => dirty ?? edited.current;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  /** Closes unless there are edits the person wants to keep. */
  const requestClose = useCallback(() => {
    if (isDirty.current() && !window.confirm(DISCARD_CHANGES_MESSAGE)) return;
    onCloseRef.current();
  }, []);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key === "Escape") requestClose();
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [requestClose]);

  // Focus the dialog so keyboard and screen reader users start inside it,
  // and return focus to where it was when the dialog closes.
  // Earlier messages make way for the dialog, so they never cover its buttons.
  useEffect(() => {
    window.dispatchEvent(new Event(DIALOG_OPENED));
  }, []);

  useEffect(() => {
    const previous = document.activeElement;
    if (dialogRef.current) initial.current = controlValues(dialogRef.current);
    dialogRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);

  // The browser's Back button closes the dialog instead of leaving the page.
  // Any other navigation leaves the page, after asking when there are edits.
  const shouldBlockFn = useCallback(
    ({
      action,
      current,
      next,
    }: {
      action: string;
      current: { pathname: string };
      next: { pathname: string };
    }) => {
      if (action === "BACK") {
        requestClose();
        return true;
      }
      return (
        current.pathname !== next.pathname &&
        isDirty.current() &&
        !window.confirm(DISCARD_CHANGES_MESSAGE)
      );
    },
    [requestClose],
  );
  const enableBeforeUnload = useCallback(() => isDirty.current(), []);
  useBlocker({ shouldBlockFn, enableBeforeUnload });

  const markEdited = () => {
    if (dialogRef.current)
      edited.current = controlValues(dialogRef.current) !== initial.current;
  };

  return (
    <div
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
      className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4 backdrop-blur-[2px]"
    >
      <section
        ref={dialogRef}
        role="dialog"
        data-testid={testId}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onChange={markEdited}
        onInput={markEdited}
        className={cx(
          "modal-dialog max-h-[90vh] w-full scroll-pt-36 scroll-pb-24 overflow-y-auto rounded-2xl border border-stone-200 bg-white shadow-2xl outline-none",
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
            onClick={requestClose}
            data-testid={testId && `${testId}-close`}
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
