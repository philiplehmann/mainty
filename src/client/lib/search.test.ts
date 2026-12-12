import { describe, expect, test } from "bun:test";
import { TypeCompiler } from "@sinclair/typebox/compiler";
import { isoDate, isoMonth } from "../../shared/api/primitives";
import {
  searchBoolean,
  searchDate,
  searchEnum,
  searchMonth,
  searchString,
} from "./search";

describe("search params", () => {
  test("keep what the API's date and month schemas accept", () => {
    const date = TypeCompiler.Compile(isoDate);
    const month = TypeCompiler.Compile(isoMonth);
    for (const value of ["2031-03-03", "2031-3-3", "03.03.2031", ""])
      expect(searchDate(value) !== undefined).toBe(date.Check(value));
    for (const value of ["2031-03", "2031-13", "2031-3", ""])
      expect(searchMonth(value) !== undefined).toBe(month.Check(value));
  });

  test("drop values of the wrong type", () => {
    expect(searchDate(20310303)).toBeUndefined();
    expect(searchString(42)).toBe("42");
    expect(searchString("")).toBeUndefined();
    expect(searchBoolean("false")).toBe(false);
    expect(searchBoolean("no")).toBeUndefined();
    expect(searchEnum(["archived"] as const, "deleted")).toBeUndefined();
  });
});
