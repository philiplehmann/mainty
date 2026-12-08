import { expect, test } from "bun:test";
import { csv } from "./csv";

test("CSV preserves punctuation, newlines and Unicode while neutralizing formulas", () => {
  expect(csv([['Müller, "Ada"', "line\nbreak", " =1+1", 12.5]])).toBe(
    '\uFEFF"Müller, ""Ada""","line\nbreak","\' =1+1","12.5"\r\n',
  );
});
