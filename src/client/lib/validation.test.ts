import { describe, expect, test } from "bun:test";
import { AbsenceModel } from "../../shared/api/absences";
import { TeamModel } from "../../shared/api/team";
import { checkInput, inputError } from "./validation";

const labels = { note: "The note", type: "The reason", id: "The ID" };
const valid = {
  id: "absence-1",
  memberId: "member-1",
  type: "vacation",
  startDate: "2031-03-03",
  endDate: "2031-03-07",
  startTime: null,
  endTime: null,
  note: "",
} as const;

const check = (input: unknown) =>
  checkInput(AbsenceModel.absence, input, labels);

describe("checkInput", () => {
  test("returns valid input", () => {
    expect(check(valid)).toEqual({ value: valid });
  });

  test("names the field the form shows", () => {
    expect(check({ ...valid, note: "n".repeat(181) })).toEqual({
      error: "The note is too long.",
    });
    expect(check({ ...valid, type: "holiday" })).toEqual({
      error: "The reason is invalid.",
    });
    expect(check({ ...valid, id: "" })).toEqual({
      error: "The ID is required.",
    });
  });

  test("names other fields after the property", () => {
    expect(check({ ...valid, startDate: "3.3.2031" })).toEqual({
      error: "The start date is invalid.",
    });
    expect(check({ ...valid, memberId: "" })).toEqual({
      error: "The member is required.",
    });
  });

  test("names the innermost property of nested input", () => {
    expect(
      inputError(TeamModel.schedule, {
        rules: [],
        exceptions: [
          { date: "2031-03-03", working: true, startTime: "8", endTime: null },
        ],
      }),
    ).toBe("The start time is invalid.");
  });
});
