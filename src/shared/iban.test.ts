import { describe, expect, test } from "bun:test";
import {
  formatIban,
  isQrIban,
  isValidIban,
  maskIban,
  normalizeIban,
  swissIid,
} from "./iban";

describe("IBAN", () => {
  test("normalizes and validates the checksum and length", () => {
    const iban = normalizeIban("ch93 0076 2011 6238 5295 7");
    expect(iban).toBe("CH9300762011623852957");
    expect(isValidIban(iban)).toBe(true);
    expect(isValidIban("DE89370400440532013000")).toBe(true);
    expect(isValidIban("GB29NWBK60161331926819")).toBe(true);
    // Wrong check digits, wrong length for the country, not an IBAN at all.
    expect(isValidIban("CH9400762011623852957")).toBe(false);
    expect(isValidIban("CH930076201162385295")).toBe(false);
    expect(isValidIban("1234")).toBe(false);
  });

  test("reads the Swiss clearing number and recognizes QR-IBANs", () => {
    expect(swissIid("CH9300762011623852957")).toBe("00762");
    expect(swissIid("DE89370400440532013000")).toBeNull();
    expect(isQrIban("CH4431999123000889012")).toBe(true);
    expect(isQrIban("CH9300762011623852957")).toBe(false);
  });

  test("formats and masks for display", () => {
    expect(formatIban("CH9300762011623852957")).toBe(
      "CH93 0076 2011 6238 5295 7",
    );
    expect(maskIban("CH9300762011623852957")).toBe("CH93 …2957");
  });
});
