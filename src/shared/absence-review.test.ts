import { describe, expect, test } from "bun:test";
import { isEffective, withReview } from "./absence-review";
import type { Absence } from "./types";

const admin = { isAdmin: true, teamMemberId: "boss" };
const member = { isAdmin: false, teamMemberId: "ada" };
const now = new Date("2026-12-07T10:00:00Z");

const request = {
  id: "absence-1",
  memberId: "ada",
  type: "vacation" as const,
  startDate: "2026-12-21",
  endDate: "2026-12-24",
  startTime: null,
  endTime: null,
  note: "",
};

const approved: Absence = {
  ...request,
  status: "approved",
  reviewedBy: "boss",
  reviewedAt: "2026-12-01T09:00:00.000Z",
};

describe("withReview", () => {
  test("a team member's new absence waits for approval", () => {
    expect(withReview(member, undefined, request, now)).toMatchObject({
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
    });
  });

  test("administrators record approved absences", () => {
    expect(withReview(admin, undefined, request, now)).toMatchObject({
      status: "approved",
      reviewedBy: "boss",
      reviewedAt: now.toISOString(),
    });
  });

  test("ignores approval fields sent by the client", () => {
    const forged = { ...request, status: "approved", reviewedBy: "ada" };
    expect(withReview(member, undefined, forged, now).status).toBe("pending");
  });

  test("changing the dates of an approved absence asks again", () => {
    const changed = { ...request, endDate: "2026-12-31" };
    expect(withReview(member, approved, changed, now)).toMatchObject({
      status: "pending",
      reviewedBy: null,
    });
  });

  test("editing only the note keeps the decision", () => {
    const changed = { ...request, note: "Visiting family" };
    expect(withReview(member, approved, changed, now)).toMatchObject({
      status: "approved",
      reviewedBy: "boss",
      note: "Visiting family",
    });
  });

  test("administrators keep the status when editing", () => {
    const pending: Absence = {
      ...request,
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
    };
    const changed = { ...request, endDate: "2026-12-31" };
    expect(withReview(admin, pending, changed, now).status).toBe("pending");
  });
});

test("rejected absences don't count", () => {
  expect(isEffective({ status: "approved" })).toBe(true);
  expect(isEffective({ status: "pending" })).toBe(true);
  expect(isEffective({ status: "rejected" })).toBe(false);
});
