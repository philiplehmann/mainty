import { expect, test } from "bun:test";
import { isEmail, normalizeEmail } from "./email";

test("normalizeEmail trims and lowercases", () => {
  expect(normalizeEmail("  Ada@Example.COM ")).toBe("ada@example.com");
});

test("isEmail checks the rough shape", () => {
  expect(isEmail("ada@example.com")).toBe(true);
  expect(isEmail("ada@example")).toBe(false);
  expect(isEmail("ada lovelace@example.com")).toBe(false);
});
