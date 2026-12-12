import { expect, test } from "bun:test";
import { occurrenceId, splitOccurrenceId } from "./occurrences";

test("occurrence IDs round-trip, even with colons in the task ID", () => {
  const id = occurrenceId("task:with:colons", "2026-03-04");
  expect(id).toBe("task:with:colons:2026-03-04");
  expect(splitOccurrenceId(id)).toEqual({
    taskId: "task:with:colons",
    date: "2026-03-04",
  });
});
