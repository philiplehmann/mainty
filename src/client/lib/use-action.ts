import { type QueryKey, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { errorMessage } from "../views/shared";

/** A confirmation, one computed from the result, or none (null). */
type Message<T> = string | null | ((result: T) => string | null);

/**
 * Runs a page's saves with a busy flag: a confirmation on success, then the
 * listed queries are refreshed. Failures go to `onError` (e.g. next to a
 * form) or, without one, to an error toast. `act` resolves to whether it
 * worked.
 */
export function useAction(
  notify: (message: string, error?: boolean) => void,
  invalidate: readonly QueryKey[],
) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function act<T>(
    action: () => Promise<T>,
    message: Message<T>,
    onError?: (message: string) => void,
  ): Promise<boolean> {
    setBusy(true);
    try {
      const result = await action();
      const text = typeof message === "function" ? message(result) : message;
      if (text) notify(text);
      for (const queryKey of invalidate)
        await queryClient.invalidateQueries({ queryKey });
      return true;
    } catch (error) {
      if (onError) onError(errorMessage(error));
      else notify(errorMessage(error), true);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, act };
}
