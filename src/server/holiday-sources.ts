import Holidays from "date-holidays";
import type {
  HolidayCountry,
  HolidayRegion,
  HolidaySuggestion,
} from "../shared/api/holidays";
import { addDaysISO, isValidISODate } from "../shared/dates";
import type { HolidayProvider, HolidaySource } from "../shared/types";
import { RequestError } from "./api/utils/errors";
import { log } from "./logger";
import { optionalServiceUrl } from "./service-url";

/**
 * Where public holidays can be imported from:
 *
 * - `date-holidays`: the date-holidays package, bundled with the server, so it
 *   works offline. Countries with their states (cantons, voivodeships, …).
 * - `openholidays`: the OpenHolidays API (https://www.openholidaysapi.org, no
 *   key), mostly European countries down to districts and municipalities.
 *   `OPENHOLIDAYS_URL` points to another instance of it, and `off` disables it.
 *
 * Only the country, region and year are sent to OpenHolidays.
 */
const OPENHOLIDAYS_DEFAULT_URL = "https://openholidaysapi.org";
const FRESH_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 10_000;
const MAX_CACHED = 500;
const LANGUAGE = "EN";

const openHolidaysUrl = () =>
  optionalServiceUrl("OPENHOLIDAYS_URL", OPENHOLIDAYS_DEFAULT_URL);

export function isProviderAvailable(provider: HolidayProvider): boolean {
  return provider === "date-holidays" || openHolidaysUrl() !== null;
}

const byName = <T extends { name: string }>(left: T, right: T) =>
  left.name.localeCompare(right.name, "en");

// --- date-holidays ---------------------------------------------------------

const builtIn = new Holidays();

function builtInCountries(): HolidayCountry[] {
  return Object.entries(builtIn.getCountries("en"))
    .map(([code, name]) => ({ code, name }))
    .sort(byName);
}

function builtInRegions(country: string): HolidayRegion[] {
  const states = builtIn.getStates(country, "en");
  if (!states) return [];
  return Object.entries(states)
    .map(([code, name]) => ({ code, name }))
    .sort(byName);
}

function builtInHolidays(
  country: string,
  region: string | null,
  year: number,
): HolidaySuggestion[] {
  if (!(country in builtIn.getCountries("en")))
    throw new RequestError(
      400,
      `date-holidays doesn't know the country ${country}.`,
    );
  if (region && !(region in (builtIn.getStates(country, "en") ?? {})))
    throw new RequestError(
      400,
      `date-holidays doesn't know the region ${region} in ${country}.`,
    );
  const calendar = region
    ? new Holidays(country, region, { languages: ["en"] })
    : new Holidays(country, { languages: ["en"] });
  return (calendar.getHolidays(year, "en") || []).map((holiday) => ({
    date: holiday.date.slice(0, 10),
    name: holiday.name,
    type: holiday.type,
  }));
}

// --- OpenHolidays ----------------------------------------------------------

interface Cached<T> {
  at: number;
  value: Promise<T>;
}

const cache = new Map<string, Cached<unknown>>();

/** Fetches JSON from OpenHolidays, cached for a day; failed requests aren't kept. */
function openHolidays(
  path: string,
  params: Record<string, string>,
): Promise<unknown> {
  const base = openHolidaysUrl();
  if (!base)
    throw new RequestError(503, "The OpenHolidays source is turned off.");
  const url = `${base}${path}?${new URLSearchParams({ ...params, languageIsoCode: LANGUAGE })}`;
  const cached = cache.get(url);
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.value;
  const value = (async () => {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      log.warn("Unable to reach OpenHolidays", { path, error });
      throw new RequestError(
        503,
        "OpenHolidays can't be reached right now. Try again later.",
      );
    }
    // Unknown countries and subdivisions answer 400 or 404.
    if (response.status === 400 || response.status === 404)
      throw new RequestError(400, "OpenHolidays doesn't know that region.");
    if (!response.ok) {
      log.warn("OpenHolidays answered with an error", {
        path,
        status: response.status,
      });
      throw new RequestError(
        503,
        "OpenHolidays can't be reached right now. Try again later.",
      );
    }
    return (await response.json()) as unknown;
  })();
  // Each region and year is its own entry; drop the oldest beyond a bound.
  if (cache.size >= MAX_CACHED) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(url, { at: Date.now(), value });
  value.catch(() => cache.delete(url));
  return value;
}

/** The English text of a localized name, or the first one there is. */
function localized(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const texts = value.filter(
    (entry): entry is { language: unknown; text: string } =>
      entry && typeof entry === "object" && typeof entry.text === "string",
  );
  const text = (
    texts.find((entry) => entry.language === LANGUAGE) ?? texts[0]
  )?.text.trim();
  return text ? text.slice(0, 100) : null;
}

function asList(body: unknown): Record<string, unknown>[] {
  return Array.isArray(body)
    ? body.filter(
        (entry): entry is Record<string, unknown> =>
          Boolean(entry) && typeof entry === "object",
      )
    : [];
}

const CODE = /^[A-Za-z0-9-]{1,40}$/;

function parseOpenHolidaysCountries(body: unknown): HolidayCountry[] {
  return asList(body)
    .flatMap((entry) => {
      const name = localized(entry.name);
      return typeof entry.isoCode === "string" &&
        /^[A-Z]{2}$/.test(entry.isoCode) &&
        name
        ? [{ code: entry.isoCode, name }]
        : [];
    })
    .sort(byName);
}

/**
 * Subdivisions nest (canton › district › municipality); they are listed
 * depth first, each with its parents' names, so a whole canton comes before
 * its parts.
 */
export function parseOpenHolidaysSubdivisions(body: unknown): HolidayRegion[] {
  const regions: HolidayRegion[] = [];
  const visit = (entries: unknown, parents: string[], depth: number) => {
    if (depth > 4) return;
    const level = asList(entries)
      .flatMap((entry) => {
        const name = localized(entry.name);
        return typeof entry.code === "string" && CODE.test(entry.code) && name
          ? [{ code: entry.code, name, children: entry.children }]
          : [];
      })
      .sort(byName);
    for (const entry of level) {
      const path = [...parents, entry.name];
      regions.push({ code: entry.code, name: path.join(" › ") });
      visit(entry.children, path, depth + 1);
    }
  };
  visit(body, [], 0);
  return regions;
}

/** One suggestion per day; multi-day holidays are spread over their dates. */
export function parseOpenHolidaysHolidays(
  body: unknown,
  year: number,
): HolidaySuggestion[] {
  const suggestions: HolidaySuggestion[] = [];
  for (const entry of asList(body)) {
    const name = localized(entry.name);
    const { startDate, endDate } = entry;
    if (
      !name ||
      typeof startDate !== "string" ||
      typeof endDate !== "string" ||
      !isValidISODate(startDate) ||
      !isValidISODate(endDate) ||
      endDate < startDate
    )
      continue;
    const type =
      typeof entry.type === "string" ? entry.type.toLowerCase() : "public";
    let days = 0;
    for (
      let date = startDate;
      date <= endDate && days < 366;
      date = addDaysISO(date, 1), days += 1
    )
      if (date.startsWith(`${year}-`)) suggestions.push({ date, name, type });
  }
  return suggestions;
}

// --- Both ------------------------------------------------------------------

export async function listCountries(
  provider: HolidayProvider,
): Promise<HolidayCountry[]> {
  if (provider === "date-holidays") return builtInCountries();
  return parseOpenHolidaysCountries(await openHolidays("/Countries", {}));
}

export async function listRegions(
  provider: HolidayProvider,
  country: string,
): Promise<HolidayRegion[]> {
  if (provider === "date-holidays") return builtInRegions(country);
  return parseOpenHolidaysSubdivisions(
    await openHolidays("/Subdivisions", { countryIsoCode: country }),
  );
}

/** What the source lists for a year, sorted by date. */
export async function suggestHolidays(
  source: HolidaySource,
  year: number,
): Promise<HolidaySuggestion[]> {
  const holidays =
    source.provider === "date-holidays"
      ? builtInHolidays(source.country, source.region, year)
      : parseOpenHolidaysHolidays(
          await openHolidays("/PublicHolidays", {
            countryIsoCode: source.country,
            ...(source.region ? { subdivisionCode: source.region } : {}),
            validFrom: `${year}-01-01`,
            validTo: `${year}-12-31`,
          }),
          year,
        );
  return holidays.sort((left, right) => left.date.localeCompare(right.date));
}
