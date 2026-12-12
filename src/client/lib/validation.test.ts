import { describe, expect, test } from "bun:test";
import { AbsenceModel } from "../../shared/api/absences";
import { FinanceModel } from "../../shared/api/finance";
import { OrganizationModel } from "../../shared/api/organizations";
import { TeamModel } from "../../shared/api/team";
import { inputError } from "./validation";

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

const absenceError = (input: unknown) =>
  inputError(AbsenceModel.absence, input);

describe("inputError", () => {
  test("is null for valid input", () => {
    expect(absenceError(valid)).toBeNull();
  });

  test("names the field after its property", () => {
    expect(absenceError({ ...valid, note: "n".repeat(181) })).toBe(
      "The note is too long.",
    );
    expect(absenceError({ ...valid, startDate: "3.3.2031" })).toBe(
      "The start date is invalid.",
    );
    expect(absenceError({ ...valid, memberId: "" })).toBe(
      "The member is required.",
    );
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

  test("explains rules about the whole object", () => {
    expect(inputError(OrganizationModel.update, {})).toBe(
      "There is nothing to save.",
    );
    expect(inputError(FinanceModel.currencies, {})).toBe(
      "There is nothing to save.",
    );
  });

  test("uses known labels for abbreviations", () => {
    expect(
      inputError(FinanceModel.paymentDetails, {
        iban: "",
        bic: null,
        street: null,
        postalCode: null,
        town: "Zurich",
        country: "CH",
      }),
    ).toBe("The IBAN is required.");
  });
});
