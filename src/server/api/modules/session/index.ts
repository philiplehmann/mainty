import { Elysia } from "elysia";
import type {
  ConfigResponse,
  SessionResponse,
} from "../../../../shared/api/session";
import { authConfig, getAuthSession } from "../../../auth";
import { config } from "../../../config";
import {
  linkRosterEntries,
  listOrganizationsForUser,
} from "../../../db/organizations";
import { applyStoredGroups } from "../../../db/role-mapping";
import { gravatarHash } from "../../../gravatar";

/** A 1×1 PNG for the test Gravatar stand-in. */
const TEST_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

export const session = new Elysia({ prefix: "/api" })
  .get(
    "/config",
    (): ConfigResponse => ({
      sso: [
        ...(authConfig.oidc
          ? [
              {
                providerId: authConfig.oidc.providerId,
                protocol: "oidc" as const,
              },
            ]
          : []),
        ...(authConfig.saml
          ? [
              {
                providerId: authConfig.saml.providerId,
                protocol: "saml" as const,
              },
            ]
          : []),
      ],
      social: (["google", "microsoft", "github"] as const).filter(
        (provider) => authConfig.social[provider],
      ),
      password: authConfig.password,
    }),
  )
  .get("/session", async ({ request }): Promise<SessionResponse> => {
    const current = await getAuthSession(request.headers);
    if (!current) return { user: null, organizations: [] };
    const { user } = current;
    // Pick up roster entries an admin added since the user last signed in.
    // Only a proven email may claim them (every account is created verified;
    // this guards against one that somehow isn't).
    if (user.emailVerified) await linkRosterEntries(user.id, user.email);
    await applyStoredGroups(user);
    return { user, organizations: await listOrganizationsForUser(user.id) };
  })
  // A fixed stand-in for the exchange-rate service in end-to-end tests.
  .get("/test/exchange-rates/latest", ({ query, status }) => {
    if (!config.playwrightTest) return status(404, { error: "Not found." });
    const rates: Record<string, number> = { CHF: 1, EUR: 1.25, USD: 1.1 };
    const base = query.base ?? "CHF";
    const unit = rates[base];
    if (!unit) return status(404, { message: "not found" });
    return {
      amount: 1,
      base,
      date: "2026-01-02",
      rates: Object.fromEntries(
        Object.entries(rates)
          .filter(([code]) => code !== base)
          .map(([code, rate]) => [code, rate / unit]),
      ),
    };
  })
  // A small stand-in for the OpenHolidays API in end-to-end tests: Switzerland
  // with the canton, district and town of Aarau, and Poland with Silesia.
  .get("/test/openholidays/:resource", ({ params, query, status }) => {
    if (!config.playwrightTest) return status(404, { error: "Not found." });
    const en = (text: string) => [{ language: "EN", text }];
    const country = query.countryIsoCode;
    if (params.resource === "Countries")
      return [
        { isoCode: "CH", name: en("Switzerland") },
        { isoCode: "PL", name: en("Poland") },
      ];
    if (country !== "CH" && country !== "PL")
      return status(400, { error: "Unknown country." });
    if (params.resource === "Subdivisions")
      return country === "CH"
        ? [
            {
              code: "CH-AG",
              name: en("Aargau"),
              children: [
                {
                  code: "CH-AG-AA",
                  name: [{ language: "DE", text: "Aarau" }],
                  children: [
                    {
                      code: "CH-AG-AA-AA",
                      name: [{ language: "DE", text: "Aarau" }],
                    },
                  ],
                },
              ],
            },
          ]
        : [{ code: "PL-SL", name: en("Silesia") }];
    if (params.resource !== "PublicHolidays")
      return status(404, { error: "Not found." });
    const year = (query.validFrom ?? "").slice(0, 4);
    const day = (date: string, name: string) => ({
      startDate: `${year}-${date}`,
      endDate: `${year}-${date}`,
      type: "Public",
      name: en(name),
    });
    return country === "CH"
      ? [
          day("01-01", "New Year's Day"),
          ...(query.subdivisionCode?.startsWith("CH-AG-AA")
            ? [day("01-02", "Berchtold's Day")]
            : []),
          day("08-01", "Swiss National Day"),
          day("12-25", "Christmas Day"),
        ]
      : [
          day("01-01", "New Year's Day"),
          day("12-24", "Christmas Eve"),
          day("12-25", "Christmas Day"),
        ];
  })
  // A stand-in for Gravatar in end-to-end tests: member@example.com has an
  // image, manager@example.com answers something that isn't one, and nobody
  // else has a Gravatar.
  .get("/test/gravatar/:hash", ({ params, status }) => {
    if (!config.playwrightTest) return status(404, { error: "Not found." });
    if (params.hash === gravatarHash("member@example.com"))
      return new Response(TEST_PNG, {
        headers: { "Content-Type": "image/png" },
      });
    if (params.hash === gravatarHash("manager@example.com"))
      return new Response("<html><script>alert(1)</script></html>", {
        headers: { "Content-Type": "image/png" },
      });
    return status(404, { error: "Not found." });
  })
  .get("/test/identity", async ({ request, status }) => {
    if (!config.playwrightTest) return status(404, { error: "Not found." });
    const current = await getAuthSession(request.headers);
    if (!current) return status(401, { error: "No signed-in session." });
    return {
      user: current.user,
      organizations: await listOrganizationsForUser(current.user.id),
    };
  });
