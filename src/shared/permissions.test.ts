import { expect, test } from "bun:test";
import { canManageMember, isAdminRole } from "./permissions";

test("isAdminRole", () => {
  expect(isAdminRole("owner")).toBe(true);
  expect(isAdminRole("admin")).toBe(true);
  expect(isAdminRole("member")).toBe(false);
});

test("canManageMember: administrators anyone, members themselves", () => {
  expect(canManageMember({ isAdmin: true, teamMemberId: "a" }, "b")).toBe(true);
  expect(canManageMember({ isAdmin: false, teamMemberId: "a" }, "a")).toBe(
    true,
  );
  expect(canManageMember({ isAdmin: false, teamMemberId: "a" }, "b")).toBe(
    false,
  );
});
