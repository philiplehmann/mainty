import { describe, expect, test } from "bun:test";
import {
  canChangeExpense,
  canRemoveExpense,
  canReviewTo,
  requestableKinds,
} from "./expenses";

const admin = { isAdmin: true, teamMemberId: "admin" };
const owner = { isAdmin: false, teamMemberId: "me" };
const other = { isAdmin: false, teamMemberId: "other" };

describe("expense rules", () => {
  test("owners change until reimbursed; administrators always", () => {
    const paid = { memberId: "me", status: "reimbursed" as const };
    const approved = { memberId: "me", status: "approved" as const };
    expect(canChangeExpense(owner, approved)).toBe(true);
    expect(canChangeExpense(owner, paid)).toBe(false);
    expect(canChangeExpense(admin, paid)).toBe(true);
    expect(canChangeExpense(other, approved)).toBe(false);
  });

  test("owners remove until approved; administrators always", () => {
    const rejected = { memberId: "me", status: "rejected" as const };
    const approved = { memberId: "me", status: "approved" as const };
    expect(canRemoveExpense(owner, rejected)).toBe(true);
    expect(canRemoveExpense(owner, approved)).toBe(false);
    expect(canRemoveExpense(admin, approved)).toBe(true);
    expect(canRemoveExpense(other, rejected)).toBe(false);
  });

  test("requests and review steps", () => {
    expect(requestableKinds("reimbursed")).toEqual(["remove", "reduce"]);
    expect(requestableKinds("approved")).toEqual(["remove"]);
    expect(requestableKinds("pending")).toEqual([]);
    expect(canReviewTo("pending", "approved")).toBe(true);
    expect(canReviewTo("approved", "reimbursed")).toBe(true);
    expect(canReviewTo("pending", "reimbursed")).toBe(false);
    expect(canReviewTo("reimbursed", "pending")).toBe(true);
    expect(canReviewTo("reimbursed", "rejected")).toBe(false);
  });
});
