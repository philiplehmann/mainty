import { type ExchangeRates, isCurrencyCode } from "../shared/currency";
import { isValidISODate } from "../shared/dates";
import { log } from "./logger";
import { optionalServiceUrl } from "./service-url";

/**
 * Reference exchange rates for rough previews of expenses in the
 * organization's currency. Defaults to Frankfurter (European Central Bank
 * reference rates, no API key); `EXCHANGE_RATES_URL` points to another
 * Frankfurter-compatible service, and `off` disables previews.
 */
const DEFAULT_URL = "https://api.frankfurter.dev/v1";
const FRESH_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 5_000;

interface Cached {
  at: number;
  ttl: number;
  rates: Promise<ExchangeRates | null>;
}

const cache = new Map<string, Cached>();

const serviceUrl = () => optionalServiceUrl("EXCHANGE_RATES_URL", DEFAULT_URL);

/** Keeps only well-formed rates; anything else counts as unavailable. */
export function parseRates(base: string, body: unknown): ExchangeRates | null {
  if (!body || typeof body !== "object") return null;
  const { base: bodyBase, date, rates } = body as Record<string, unknown>;
  if (bodyBase !== base || typeof date !== "string") return null;
  if (!isValidISODate(date)) return null;
  if (!rates || typeof rates !== "object") return null;
  const clean: Record<string, number> = {};
  for (const [code, rate] of Object.entries(rates))
    if (
      isCurrencyCode(code) &&
      typeof rate === "number" &&
      Number.isFinite(rate) &&
      rate > 0
    )
      clean[code] = rate;
  return { base, date, rates: clean };
}

async function download(
  url: string,
  base: string,
): Promise<ExchangeRates | null> {
  try {
    const response = await fetch(
      `${url}/latest?base=${encodeURIComponent(base)}`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    // Unsupported base currencies answer 404: no preview for them.
    if (!response.ok) return null;
    return parseRates(base, await response.json());
  } catch (error) {
    log.warn("Unable to load exchange rates", { base, error });
    return null;
  }
}

/** The latest rates for `base`, cached for a few hours; null if unavailable. */
export async function latestRates(base: string): Promise<ExchangeRates | null> {
  const url = serviceUrl();
  if (!url) return null;
  const key = `${url} ${base}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < cached.ttl) return cached.rates;
  const entry: Cached = {
    at: Date.now(),
    ttl: FRESH_MS,
    rates: download(url, base),
  };
  cache.set(key, entry);
  const rates = await entry.rates;
  // Try again sooner after a failure; keep serving older rates meanwhile.
  if (!rates) {
    entry.ttl = RETRY_MS;
    const previous = cached && (await cached.rates);
    if (previous) {
      entry.rates = Promise.resolve(previous);
      return previous;
    }
  }
  return rates;
}
