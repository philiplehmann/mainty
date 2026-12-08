import type { MaintenanceState } from "../../shared/types";

/** Rebase independent edits; overlapping edits are never silently overwritten. */
export function mergePlan(
  base: MaintenanceState,
  draft: MaintenanceState,
  latest: MaintenanceState,
): { state: MaintenanceState; conflicts: string[] } {
  const conflicts: string[] = [];
  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  function merge(a: unknown, b: unknown, c: unknown, path: string): unknown {
    if (same(a, b)) return c;
    if (same(a, c) || same(b, c)) return b;
    if (
      Array.isArray(a) &&
      Array.isArray(b) &&
      Array.isArray(c) &&
      [...a, ...b, ...c].every(
        (item) =>
          item && typeof item === "object" && typeof item.id === "string",
      )
    ) {
      const ids = [...new Set([...c, ...b].map((item) => item.id as string))];
      return ids
        .map((id) =>
          merge(
            a.find((item) => item.id === id),
            b.find((item) => item.id === id),
            c.find((item) => item.id === id),
            `${path}[${id}]`,
          ),
        )
        .filter((item) => item !== undefined);
    }
    if (
      a &&
      b &&
      c &&
      typeof a === "object" &&
      typeof b === "object" &&
      typeof c === "object" &&
      !Array.isArray(a) &&
      !Array.isArray(b) &&
      !Array.isArray(c)
    ) {
      const before = a as Record<string, unknown>,
        edited = b as Record<string, unknown>,
        current = c as Record<string, unknown>;
      return Object.fromEntries(
        [
          ...new Set([
            ...Object.keys(before),
            ...Object.keys(edited),
            ...Object.keys(current),
          ]),
        ].map((key) => [
          key,
          merge(
            before[key],
            edited[key],
            current[key],
            path ? `${path}.${key}` : key,
          ),
        ]),
      );
    }
    conflicts.push(path);
    return c;
  }
  const state = merge(
    { ...base, revision: latest.revision },
    { ...draft, revision: latest.revision },
    latest,
    "",
  ) as MaintenanceState;
  return { state, conflicts };
}
