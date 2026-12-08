/**
 * Validators for URL search params. The router parses values as JSON first,
 * so numbers and booleans may arrive typed; anything unexpected is dropped,
 * which makes the page fall back to its default.
 */

export function searchString(value: unknown): string | undefined {
  if (typeof value === "number") return String(value);
  return typeof value === "string" && value ? value : undefined;
}

export function searchBoolean(value: unknown): boolean | undefined {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return undefined;
}

export function searchEnum<T extends string>(
  values: readonly T[],
  value: unknown,
): T | undefined {
  return values.find((candidate) => candidate === value);
}

/** A YYYY-MM-DD date. */
export function searchDate(value: unknown): string | undefined {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : undefined;
}

/** A YYYY-MM month. */
export function searchMonth(value: unknown): string | undefined {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
    ? value
    : undefined;
}

/** "all" in a person filter means everyone. */
export const EVERYONE = "all";
