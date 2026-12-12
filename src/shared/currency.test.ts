import { describe, expect, test } from "bun:test";
import {
  centsToDecimal,
  changeCurrencySettings,
  claimedCents,
  currencyCodes,
  DEFAULT_CURRENCIES,
  DEFAULT_CURRENCY,
  isCurrencyCode,
  moneyText,
  parseAmountCents,
  previewInBase,
} from "./currency";

const current = { currency: "CHF", currencies: ["CHF", "EUR"] };

describe("currency codes", () => {
  test("include the common currencies and the defaults", () => {
    for (const code of [DEFAULT_CURRENCY, ...DEFAULT_CURRENCIES, "JPY"])
      expect(currencyCodes).toContain(code);
  });

  test("reject unknown or malformed codes", () => {
    expect(isCurrencyCode("CHF")).toBe(true);
    expect(isCurrencyCode("chf")).toBe(false);
    expect(isCurrencyCode("XYZ")).toBe(false);
    expect(isCurrencyCode("")).toBe(false);
  });
});

describe("changeCurrencySettings", () => {
  test("adds and removes currencies, dropping duplicates", () => {
    expect(
      changeCurrencySettings(current, {
        currencies: ["CHF", "EUR", "JPY", "JPY"],
      }),
    ).toEqual({ currency: "CHF", currencies: ["CHF", "EUR", "JPY"] });
    expect(changeCurrencySettings(current, { currencies: ["CHF"] })).toEqual({
      currency: "CHF",
      currencies: ["CHF"],
    });
  });

  test("adds a new default currency to the list", () => {
    expect(changeCurrencySettings(current, { currency: "USD" })).toEqual({
      currency: "USD",
      currencies: ["CHF", "EUR", "USD"],
    });
  });

  test("refuses to remove the default or to use unknown codes", () => {
    expect(changeCurrencySettings(current, { currencies: ["EUR"] })).toEqual({
      error:
        "CHF is the default currency. Choose another default before removing it.",
    });
    expect(changeCurrencySettings(current, { currency: "XYZ" })).toEqual({
      error: "XYZ isn't a known currency.",
    });
    expect(
      changeCurrencySettings(current, { currencies: currencyCodes.slice() }),
    ).toEqual({ error: "Offer at most 50 currencies." });
  });
});

describe("previewInBase", () => {
  const exchange = {
    base: "CHF",
    date: "2026-01-02",
    rates: { EUR: 1.25, USD: 0 },
  };

  test("converts with the rate for one unit of the base currency", () => {
    expect(previewInBase(1250, "EUR", exchange)).toBe(1000);
    expect(previewInBase(999, "CHF", exchange)).toBe(999);
  });

  test("has no preview without a usable rate", () => {
    expect(previewInBase(100, "JPY", exchange)).toBeNull();
    expect(previewInBase(100, "USD", exchange)).toBeNull();
  });
});

describe("amounts", () => {
  test("parseAmountCents reads dots and commas", () => {
    expect(parseAmountCents("12,50")).toBe(1250);
    expect(parseAmountCents("0.1")).toBe(10);
    expect(parseAmountCents("abc")).toBeNaN();
  });

  test("formats cents", () => {
    expect(centsToDecimal(123456)).toBe("1234.56");
    expect(centsToDecimal(5, ",")).toBe("0,05");
    expect(moneyText(1250, "CHF")).toBe("CHF 12.50");
  });

  test("claimedCents subtracts repayments", () => {
    expect(
      claimedCents(1000, [{ amountCents: 300 }, { amountCents: 200 }]),
    ).toBe(500);
  });
});
