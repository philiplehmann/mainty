import { describe, expect, test } from "bun:test";
import { parseGroupsClaim, roleForGroups } from "./role-mapping";

describe("roleForGroups", () => {
  const mapping = { ownerGroup: "owners", adminGroup: "admins" };

  test("the owner group wins over the admin group", () => {
    expect(roleForGroups(mapping, ["admins", "owners"])).toBe("owner");
  });

  test("the admin group grants admin", () => {
    expect(roleForGroups(mapping, ["staff", "admins"])).toBe("admin");
  });

  test("anyone else is a member", () => {
    expect(roleForGroups(mapping, ["staff"])).toBe("member");
    expect(roleForGroups(mapping, [])).toBe("member");
  });

  test("without an admin group only owners rise above member", () => {
    expect(
      roleForGroups({ ownerGroup: "owners", adminGroup: null }, ["admins"]),
    ).toBe("member");
  });

  test("group names match exactly", () => {
    expect(roleForGroups(mapping, ["/owners", "Owners"])).toBe("member");
  });
});

describe("parseGroupsClaim", () => {
  test("reads an array of strings, trimmed and without duplicates", () => {
    expect(parseGroupsClaim([" owners ", "admins", "owners", ""])).toEqual([
      "owners",
      "admins",
    ]);
  });

  test("reads a single string", () => {
    expect(parseGroupsClaim("owners")).toEqual(["owners"]);
  });

  test("ignores anything that isn't a group name", () => {
    expect(parseGroupsClaim(undefined)).toEqual([]);
    expect(parseGroupsClaim({ owners: true })).toEqual([]);
    expect(parseGroupsClaim([1, null, "x".repeat(201), "ok"])).toEqual(["ok"]);
  });
});
