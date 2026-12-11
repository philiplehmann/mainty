/** IBAN lengths by country (ISO 13616 registry); other countries pass on the checksum alone. */
// biome-ignore format: a table
const IBAN_LENGTHS: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22,
  BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DK: 18, DO: 28,
  EE: 20, EG: 29, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23,
  GL: 18, GR: 27, GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26,
  IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20,
  LV: 21, MC: 27, MD: 24, ME: 22, MK: 19, MR: 27, MT: 31, MU: 30, NL: 18,
  NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, SA: 24,
  SC: 31, SE: 24, SI: 19, SK: 24, SM: 27, ST: 25, SV: 28, TL: 23, TN: 24,
  TR: 26, UA: 29, VA: 22, VG: 24, XK: 20,
};

/** "ch93 0076 2011…" → "CH9300762011…". */
export function normalizeIban(value: string): string {
  return value.replace(/[\s-]/g, "").toUpperCase();
}

/** Format and ISO 7064 mod 97-10 checksum of a normalized IBAN. */
export function isValidIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const length = IBAN_LENGTHS[iban.slice(0, 2)];
  if (length && iban.length !== length) return false;
  const digits = [...`${iban.slice(4)}${iban.slice(0, 4)}`]
    .map((char) => (/\d/.test(char) ? char : String(char.charCodeAt(0) - 55)))
    .join("");
  let remainder = 0;
  for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  return remainder === 1;
}

/** Swiss and Liechtenstein IBANs carry the bank's clearing number (IID). */
export function isSwissIban(iban: string): boolean {
  return iban.startsWith("CH") || iban.startsWith("LI");
}

/** The five-digit institution identification (IID) inside a CH/LI IBAN. */
export function swissIid(iban: string): string | null {
  return isSwissIban(iban) ? iban.slice(4, 9) : null;
}

/** QR-IBANs (IID 30000–31999) only take QR-bill payments, not ordinary transfers. */
export function isQrIban(iban: string): boolean {
  const iid = Number(swissIid(iban));
  return iid >= 30000 && iid <= 31999;
}

/** "CH9300762011623852957" → "CH93 0076 2011 6238 5295 7". */
export function formatIban(iban: string): string {
  return iban.replace(/(.{4})(?=.)/g, "$1 ");
}

/** Keeps the country, check digits and last four characters, for logs. */
export function maskIban(iban: string): string {
  return `${iban.slice(0, 4)} …${iban.slice(-4)}`;
}

export const BIC_PATTERN = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;
