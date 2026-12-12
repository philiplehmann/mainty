import { afterEach, describe, expect, mock, test } from "bun:test";
import { gravatarFor, gravatarHash } from "./gravatar";

const realFetch = globalThis.fetch;
const realUrl = process.env.GRAVATAR_URL;

afterEach(() => {
  globalThis.fetch = realFetch;
  if (realUrl === undefined) delete process.env.GRAVATAR_URL;
  else process.env.GRAVATAR_URL = realUrl;
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

function serve(respond: (url: string) => Response | Promise<Response>) {
  const fetchMock = mock((input: string | URL | Request) =>
    Promise.resolve(respond(String(input))),
  );
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

// The cache is per URL, so every test uses its own address.
let counter = 0;
const address = () => `person-${++counter}-${Date.now()}@example.com`;

describe("gravatarHash", () => {
  test("is the SHA-256 of the trimmed, lowercased address", () => {
    // The example from Gravatar's documentation.
    expect(gravatarHash(" MyEmailAddress@example.com ")).toBe(
      "84059b07d4be67b806386c0aad8070a23f18836bbaae342275dc0a83414c32ee",
    );
  });
});

describe("gravatarFor", () => {
  test("asks the service by hash and keeps the image for an hour", async () => {
    process.env.GRAVATAR_URL = "https://avatars.test/avatar/";
    const email = address();
    const fetchMock = serve(
      () => new Response(PNG, { headers: { "Content-Type": "image/png" } }),
    );
    const image = await gravatarFor(email);
    expect(image?.type).toBe("image/png");
    expect(Buffer.from(image?.bytes ?? []).equals(PNG)).toBe(true);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `https://avatars.test/avatar/${gravatarHash(email)}?s=192&d=404`,
    );
    await gravatarFor(email);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("is null when there is no Gravatar", async () => {
    serve(() => new Response("Not found", { status: 404 }));
    expect(await gravatarFor(address())).toBeNull();
  });

  test("only passes on raster images, checked by content", async () => {
    for (const body of [
      '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>',
      "<html><script>alert(1)</script></html>",
    ]) {
      serve(
        () => new Response(body, { headers: { "Content-Type": "image/png" } }),
      );
      expect(await gravatarFor(address())).toBeNull();
    }
  });

  test("refuses oversized images without reading them", async () => {
    serve(
      () =>
        new Response(PNG, {
          headers: {
            "Content-Type": "image/png",
            "Content-Length": String(1024 * 1024),
          },
        }),
    );
    expect(await gravatarFor(address())).toBeNull();
  });

  test("is null when the service fails", async () => {
    serve(() => {
      throw new Error("offline");
    });
    expect(await gravatarFor(address())).toBeNull();
    serve(() => new Response("Oops", { status: 500 }));
    expect(await gravatarFor(address())).toBeNull();
  });

  test("never asks when turned off", async () => {
    process.env.GRAVATAR_URL = "off";
    const fetchMock = serve(() => new Response(PNG));
    expect(await gravatarFor(address())).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
