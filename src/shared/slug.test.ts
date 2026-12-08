import { describe, expect, test } from "bun:test";
import { isValidSlug, SLUG_MAX_LENGTH, slugify } from "./slug";

describe("slugify", () => {
  test("lowercases and joins words with hyphens", () => {
    expect(slugify("Facilities Zurich")).toBe("facilities-zurich");
  });

  test("strips diacritics and punctuation", () => {
    expect(slugify("  Gebäude & Technik – Zürich!  ")).toBe(
      "gebaude-technik-zurich",
    );
  });

  test("spells out ß", () => {
    expect(slugify("Straße")).toBe("strasse");
  });

  test("falls back when nothing usable remains", () => {
    expect(slugify("")).toBe("org");
    expect(slugify("日本")).toBe("org");
  });

  test("caps the length without a trailing hyphen", () => {
    const slug = slugify(`${"a".repeat(SLUG_MAX_LENGTH - 1)} b`);
    expect(slug).toBe("a".repeat(SLUG_MAX_LENGTH - 1));
    expect(isValidSlug(slug)).toBe(true);
  });
});

describe("isValidSlug", () => {
  test("accepts hyphenated lowercase words", () => {
    expect(isValidSlug("facilities-zurich-2")).toBe(true);
  });

  test("rejects uppercase, double or edge hyphens, and overlong values", () => {
    for (const value of ["Acme", "a--b", "-a", "a-", "", "a".repeat(61)])
      expect(isValidSlug(value)).toBe(false);
  });
});
