import { afterEach, describe, expect, mock, test } from "bun:test";
import {
  isProviderAvailable,
  listCountries,
  listRegions,
  parseOpenHolidaysHolidays,
  parseOpenHolidaysSubdivisions,
  suggestHolidays,
} from "./holiday-sources";

const realFetch = globalThis.fetch;
const realUrl = process.env.OPENHOLIDAYS_URL;

afterEach(() => {
  globalThis.fetch = realFetch;
  if (realUrl === undefined) delete process.env.OPENHOLIDAYS_URL;
  else process.env.OPENHOLIDAYS_URL = realUrl;
});

function serve(respond: (url: string) => Response) {
  const fetchMock = mock((input: string | URL | Request) =>
    Promise.resolve(respond(String(input))),
  );
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const en = (text: string) => [{ language: "EN", text }];

describe("date-holidays", () => {
  test("lists countries and Swiss cantons", async () => {
    const countries = await listCountries("date-holidays");
    expect(countries).toContainEqual({ code: "PL", name: "Poland" });
    const cantons = await listRegions("date-holidays", "CH");
    expect(cantons.find((canton) => canton.code === "AG")?.name).toContain(
      "Aargau",
    );
  });

  test("suggests a year's holidays with their kind", async () => {
    const aargau = await suggestHolidays(
      { provider: "date-holidays", country: "CH", region: "AG" },
      2027,
    );
    expect(aargau).toContainEqual({
      date: "2027-01-02",
      name: "Berchtoldstag",
      type: "public",
    });
    expect(aargau.every((holiday) => holiday.date.startsWith("2027-"))).toBe(
      true,
    );
    const poland = await suggestHolidays(
      { provider: "date-holidays", country: "PL", region: null },
      2027,
    );
    expect(poland.find((holiday) => holiday.date === "2027-11-11")?.type).toBe(
      "public",
    );
  });

  test("refuses unknown countries and regions", async () => {
    await expect(
      suggestHolidays(
        { provider: "date-holidays", country: "ZZ", region: null },
        2027,
      ),
    ).rejects.toThrow("doesn't know");
    await expect(
      suggestHolidays(
        { provider: "date-holidays", country: "CH", region: "XX" },
        2027,
      ),
    ).rejects.toThrow("doesn't know");
  });
});

describe("OpenHolidays", () => {
  test("lists nested subdivisions with their parents' names", () => {
    expect(
      parseOpenHolidaysSubdivisions([
        {
          code: "CH-ZH",
          name: en("Zurich"),
        },
        {
          code: "CH-AG",
          name: en("Aargau"),
          children: [
            {
              code: "CH-AG-AA",
              name: [{ language: "DE", text: "Aarau" }],
              children: [{ code: "bad code!", name: en("Ignored") }],
            },
          ],
        },
        { code: "CH-XX" },
      ]),
    ).toEqual([
      { code: "CH-AG", name: "Aargau" },
      { code: "CH-AG-AA", name: "Aargau › Aarau" },
      { code: "CH-ZH", name: "Zurich" },
    ]);
  });

  test("spreads multi-day holidays over the year's dates", () => {
    expect(
      parseOpenHolidaysHolidays(
        [
          {
            startDate: "2026-12-31",
            endDate: "2027-01-01",
            type: "Public",
            name: en("Turn of the year"),
          },
          { startDate: "2027-13-01", endDate: "2027-13-01", name: en("Bad") },
          { startDate: "2027-05-01", endDate: "2027-05-01" },
        ],
        2027,
      ),
    ).toEqual([
      { date: "2027-01-01", name: "Turn of the year", type: "public" },
    ]);
  });

  test("asks for the region and year, and caches the answer", async () => {
    process.env.OPENHOLIDAYS_URL = "https://holidays.test/";
    const fetchMock = serve(
      () =>
        new Response(
          JSON.stringify([
            {
              startDate: "2031-08-01",
              endDate: "2031-08-01",
              type: "Public",
              name: en("Swiss National Day"),
            },
          ]),
        ),
    );
    const source = {
      provider: "openholidays" as const,
      country: "CH",
      region: "CH-AG-AA",
    };
    expect(await suggestHolidays(source, 2031)).toEqual([
      { date: "2031-08-01", name: "Swiss National Day", type: "public" },
    ]);
    await suggestHolidays(source, 2031);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.origin + url.pathname).toBe(
      "https://holidays.test/PublicHolidays",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      countryIsoCode: "CH",
      subdivisionCode: "CH-AG-AA",
      validFrom: "2031-01-01",
      validTo: "2031-12-31",
      languageIsoCode: "EN",
    });
  });

  test("explains failures and doesn't keep them", async () => {
    process.env.OPENHOLIDAYS_URL = "https://failing.test";
    serve(() => new Response("oops", { status: 500 }));
    await expect(listCountries("openholidays")).rejects.toThrow(
      "can't be reached",
    );
    serve(() => new Response("[]", { status: 400 }));
    await expect(listRegions("openholidays", "ZZ")).rejects.toThrow(
      "doesn't know",
    );
    const fetchMock = serve(
      () =>
        new Response(
          JSON.stringify([{ isoCode: "CH", name: en("Switzerland") }]),
        ),
    );
    expect(await listCountries("openholidays")).toEqual([
      { code: "CH", name: "Switzerland" },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("can be turned off", async () => {
    process.env.OPENHOLIDAYS_URL = "off";
    expect(isProviderAvailable("openholidays")).toBe(false);
    expect(isProviderAvailable("date-holidays")).toBe(true);
    await expect(listCountries("openholidays")).rejects.toThrow("turned off");
  });
});
