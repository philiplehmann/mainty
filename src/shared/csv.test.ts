import { expect, test } from "bun:test";
import { csv } from "./csv";

test("quotes fields, adds a BOM and CRLF, and defuses formulas in text", () => {
  expect(
    csv([
      ["a", 'say "hi"', "=SUM(A1)", " -1"],
      [1, -2],
    ]),
  ).toBe(`﻿"a","say ""hi""","'=SUM(A1)","' -1"\r\n"1","-2"\r\n`);
});

test("CSV preserves punctuation, newlines and Unicode while neutralizing formulas", () => {
  expect(csv([['Müller, "Ada"', "line\nbreak", " =1+1", 12.5]])).toBe(
    '\uFEFF"Müller, ""Ada""","line\nbreak","\' =1+1","12.5"\r\n',
  );
});
