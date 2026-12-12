import { useBlocker } from "@tanstack/react-router";
import { type SyntheticEvent, useCallback, useRef, useState } from "react";

export const DISCARD_CHANGES_MESSAGE =
  "You have unsaved changes. Leave and discard them?";

/**
 * The current values of every field inside `root`, as one string, so two
 * moments can be compared. Typing a value and changing it back counts as no
 * change.
 */
export function controlValues(root: Element): string {
  return [...root.querySelectorAll("input, select, textarea")]
    .map((control) => {
      if (control instanceof HTMLInputElement) {
        if (control.type === "checkbox" || control.type === "radio")
          return String(control.checked);
        if (control.type === "file")
          return [...(control.files ?? [])]
            .map((file) => `${file.name}:${file.size}`)
            .join(",");
        return control.value;
      }
      if (
        control instanceof HTMLSelectElement ||
        control instanceof HTMLTextAreaElement
      )
        return control.value;
      return "";
    })
    .join("\u0000");
}

/**
 * Asks before leaving the page (another page, Back, closing the tab) while
 * `isDirty()` is true. Changing only the search params of the same page, such
 * as a filter, never asks.
 */
export function useUnsavedChangesGuard(isDirty: () => boolean) {
  const dirtyRef = useRef(isDirty);
  dirtyRef.current = isDirty;
  const shouldBlockFn = useCallback(
    ({
      current,
      next,
    }: {
      current: { pathname: string };
      next: { pathname: string };
    }) =>
      current.pathname !== next.pathname &&
      dirtyRef.current() &&
      !window.confirm(DISCARD_CHANGES_MESSAGE),
    [],
  );
  const enableBeforeUnload = useCallback(() => dirtyRef.current(), []);
  useBlocker({ shouldBlockFn, enableBeforeUnload });
}

/**
 * Tracks whether a form on the page has unsaved edits and asks before they
 * are lost. Spread `formProps` on the `<form>` and call `reset()` once the
 * edits are saved.
 */
export function useDirtyForm() {
  /** The field values when editing started; null while nothing was edited. */
  const initial = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const [dirty, setDirty] = useState(false);
  useUnsavedChangesGuard(() => dirtyRef.current);
  const update = useCallback((next: boolean) => {
    dirtyRef.current = next;
    setDirty(next);
  }, []);
  const onFocus = useCallback((event: SyntheticEvent<HTMLFormElement>) => {
    initial.current ??= controlValues(event.currentTarget);
  }, []);
  const onChange = useCallback(
    (event: SyntheticEvent<HTMLFormElement>) => {
      const now = controlValues(event.currentTarget);
      initial.current ??= now;
      update(now !== initial.current);
    },
    [update],
  );
  const reset = useCallback(() => {
    initial.current = null;
    update(false);
  }, [update]);
  return {
    dirty,
    reset,
    formProps: { onFocus, onChange, onInput: onChange },
  };
}
