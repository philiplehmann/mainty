import { describe, expect, test } from "bun:test";
import { AbsenceModel } from "../../shared/api/absences";
import { formError } from "./validation";

const labels = { note: "The note", type: "The reason" };
const valid = {
  id: "absence-1",
  memberId: "member-1",
  type: "vacation",
  startDate: "2031-03-03",
  endDate: "2031-03-07",
  startTime: null,
  endTime: null,
  note: "",
};

function errorFor(input: unknown) {
  const result = AbsenceModel.absence.safeParse(input);
  return result.success ? null : formError(result.error, labels);
}

describe("formError", () => {
  test("names the field the form shows", () => {
    expect(errorFor({ ...valid, note: "n".repeat(181) })).toBe(
      "The note is too long.",
    );
    expect(errorFor({ ...valid, type: "holiday" })).toBe(
      "The reason is invalid.",
    );
  });

  test("falls back for fields without a label", () => {
    expect(errorFor({ ...valid, startDate: "3.3.2031" })).toBe(
      "A field is invalid.",
    );
  });

  test("accepts valid input", () => {
    expect(errorFor(valid)).toBeNull();
  });
});
