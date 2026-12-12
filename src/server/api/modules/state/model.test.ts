import { describe, expect, test } from "bun:test";
import { TypeCompiler } from "@sinclair/typebox/compiler";
import { StateModel } from "../../../../shared/api/state";

const occurrences = TypeCompiler.Compile(
  StateModel.state.properties.occurrences,
);

describe("state model", () => {
  test("occurrence keys are a task and date, at most 140 characters", () => {
    const record = { completed: true };
    expect(occurrences.Check({ "task-1:2031-01-01": record })).toBe(true);
    expect(occurrences.Check({ "task-1": record })).toBe(false);
    const long = `${"t".repeat(130)}:2031-01-01`;
    expect(long.length).toBe(141);
    expect(occurrences.Check({ [long]: record })).toBe(false);
    expect(occurrences.Check({ [long.slice(1)]: record })).toBe(true);
  });
});
