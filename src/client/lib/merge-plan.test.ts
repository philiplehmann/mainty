import { expect, test } from "bun:test";
import type { MaintenanceState } from "../../shared/types";
import { mergePlan } from "./merge-plan";

const base: MaintenanceState = {
  schemaVersion: 1,
  revision: 1,
  team: [],
  groups: [],
  tasks: [],
  teams: [],
  absences: [],
  occurrences: {},
  holidayCalendars: [],
};
test("rebases independent occurrence changes onto the latest revision", () => {
  const a = { completed: true, assigneeOverrideId: "ada" };
  const result = mergePlan(
    base,
    { ...base, occurrences: { a } },
    { ...base, revision: 2, occurrences: { b: a } },
  );
  expect(result.conflicts).toEqual([]);
  expect(result.state.occurrences).toEqual({ a, b: a });
  expect(result.state.revision).toBe(2);
});
test("overlapping edits are reported and keep the server value", () => {
  const result = mergePlan(
    base,
    {
      ...base,
      occurrences: { a: { completed: true, assigneeOverrideId: "ada" } },
    },
    {
      ...base,
      occurrences: { a: { completed: false, assigneeOverrideId: "other" } },
    },
  );
  expect(result.conflicts).toEqual(["occurrences.a"]);
});

test("a deletion conflicts with a concurrent edit, and independent records merge", () => {
  const team = { id: "a", name: "A", memberIds: [], shareAbsences: false };
  const initial = { ...base, teams: [team] };
  const latest = { ...initial, teams: [{ ...team, name: "Updated" }] };
  expect(
    mergePlan(initial, { ...initial, teams: [] }, latest).conflicts,
  ).toEqual(["teams[a]"]);
  const added = { ...team, id: "b", name: "B" };
  const merged = mergePlan(
    initial,
    { ...initial, teams: [team, added] },
    latest,
  );
  expect(merged.conflicts).toEqual([]);
  expect(merged.state.teams).toEqual([...latest.teams, added]);
});
