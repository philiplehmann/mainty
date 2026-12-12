/** Used for new organizations and expenses without an explicit currency. */
export const DEFAULT_CURRENCY = "CHF";

/** The currencies a new organization offers for expenses; admins add more. */
export const DEFAULT_CURRENCIES = ["CHF", "EUR", "USD", "GBP"] as const;

/** Upper bound for an organization's currency list. */
export const MAX_CURRENCIES = 50;

/** ISO 4217 codes the runtime can format, e.g. `CHF`, `EUR`. */
export const currencyCodes: readonly string[] = Intl.supportedValuesOf(
  "currency",
).filter((code) => /^[A-Z]{3}$/.test(code));

const known = new Set(currencyCodes);

export function isCurrencyCode(value: string): boolean {
  return known.has(value);
}

export interface CurrencySettings {
  /** Pre-selected for new expenses; always part of `currencies`. */
  currency: string;
  /** The currencies members can choose for an expense. */
  currencies: string[];
}

/**
 * Applies a settings change. A new default currency is added to the list if
 * needed; the default itself can't be removed. Returns an error message for
 * invalid input.
 */
export function changeCurrencySettings(
  current: CurrencySettings,
  change: Partial<CurrencySettings>,
): CurrencySettings | { error: string } {
  const currency = change.currency ?? current.currency;
  const requested = change.currencies ?? current.currencies;
  const unknown = [currency, ...requested].find(
    (code) => !isCurrencyCode(code),
  );
  if (unknown) return { error: `${unknown} isn't a known currency.` };
  const currencies = [...new Set(requested)];
  if (!currencies.includes(currency)) {
    if (change.currencies)
      return {
        error: `${currency} is the default currency. Choose another default before removing it.`,
      };
    currencies.push(currency);
  }
  if (currencies.length > MAX_CURRENCIES)
    return { error: `Offer at most ${MAX_CURRENCIES} currencies.` };
  return { currency, currencies };
}

/** Rates relative to `base`: one unit of `base` buys `rates[code]` of `code`. */
export interface ExchangeRates {
  base: string;
  /** The day the reference rates were published (YYYY-MM-DD). */
  date: string;
  rates: Record<string, number>;
}

/**
 * The amount in the base currency, in cents, for a rough preview only. Null
 * when there's no rate for the currency.
 */
export function previewInBase(
  cents: number,
  currency: string,
  exchange: ExchangeRates,
): number | null {
  if (currency === exchange.base) return cents;
  const rate = exchange.rates[currency];
  return rate && Number.isFinite(rate) && rate > 0
    ? Math.round(cents / rate)
    : null;
}
