import { describe, expect, test } from "bun:test";
import type { MaintenanceState } from "../../../../shared/types";
import { stateForViewer } from "./service";

const absence = (id: string, memberId: string, note: string) => ({
  id,
  memberId,
  type: "other" as const,
  startDate: "2031-03-03",
  endDate: "2031-03-03",
  startTime: null,
  endTime: null,
  note,
  status: "approved" as const,
  reviewedBy: null,
  reviewedAt: null,
});

const state = {
  absences: [
    absence("own", "me", "My dentist"),
    absence("theirs", "colleague", "Their surgery"),
  ],
} as unknown as MaintenanceState;

describe("stateForViewer", () => {
  test("blanks other people's absence notes for team members", () => {
    const seen = stateForViewer(state, {
      isAdmin: false,
      teamMemberId: "me",
    });
    expect(seen.absences.map((entry) => entry.note)).toEqual([
      "My dentist",
      "",
    ]);
  });

  test("shows administrators every note", () => {
    expect(stateForViewer(state, { isAdmin: true, teamMemberId: "me" })).toBe(
      state,
    );
  });
});
