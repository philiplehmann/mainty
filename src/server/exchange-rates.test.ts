import { afterEach, describe, expect, mock, test } from "bun:test";
import { latestRates, parseRates } from "./exchange-rates";

const realFetch = globalThis.fetch;
const realUrl = process.env.EXCHANGE_RATES_URL;

afterEach(() => {
  globalThis.fetch = realFetch;
  if (realUrl === undefined) delete process.env.EXCHANGE_RATES_URL;
  else process.env.EXCHANGE_RATES_URL = realUrl;
});

function serve(respond: (url: string) => Response) {
  const fetchMock = mock((input: string | URL | Request) =>
    Promise.resolve(respond(String(input))),
  );
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe("parseRates", () => {
  test("keeps well-formed positive rates", () => {
    expect(
      parseRates("CHF", {
        amount: 1,
        base: "CHF",
        date: "2026-01-02",
        rates: { EUR: 1.07, USD: -1, bad: 2, GBP: "0.9" },
      }),
    ).toEqual({ base: "CHF", date: "2026-01-02", rates: { EUR: 1.07 } });
  });

  test("rejects a different base or a malformed body", () => {
    expect(parseRates("CHF", { base: "EUR", date: "2026-01-02" })).toBeNull();
    expect(parseRates("CHF", { base: "CHF", date: "yesterday" })).toBeNull();
    expect(parseRates("CHF", "nope")).toBeNull();
  });
});

describe("latestRates", () => {
  test("asks the configured service once and caches the answer", async () => {
    process.env.EXCHANGE_RATES_URL = "https://rates.test/cache/";
    const fetchMock = serve(() =>
      Response.json({ base: "CHF", date: "2026-01-02", rates: { EUR: 1.25 } }),
    );
    const first = await latestRates("CHF");
    const second = await latestRates("CHF");
    expect(first).toEqual({
      base: "CHF",
      date: "2026-01-02",
      rates: { EUR: 1.25 },
    });
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://rates.test/cache/latest?base=CHF",
    );
  });

  test("answers null when the service fails or is turned off", async () => {
    process.env.EXCHANGE_RATES_URL = "https://rates.test/failing";
    serve(() => new Response("not found", { status: 404 }));
    expect(await latestRates("XAF")).toBeNull();

    process.env.EXCHANGE_RATES_URL = "off";
    const fetchMock = serve(() => Response.json({}));
    expect(await latestRates("CHF")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
