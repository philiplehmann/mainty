import { Elysia } from "elysia";
import type {
  ConfigResponse,
  SessionResponse,
} from "../../../../shared/api/session";
import { authConfig, getAuthSession } from "../../../auth";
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
    if (process.env.PLAYWRIGHT_TEST !== "1")
      return status(404, { error: "Not found." });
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
  // A stand-in for Gravatar in end-to-end tests: member@example.com has an
  // image, manager@example.com answers something that isn't one, and nobody
  // else has a Gravatar.
  .get("/test/gravatar/:hash", ({ params, status }) => {
    if (process.env.PLAYWRIGHT_TEST !== "1")
      return status(404, { error: "Not found." });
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
    if (process.env.PLAYWRIGHT_TEST !== "1")
      return status(404, { error: "Not found." });
    const current = await getAuthSession(request.headers);
    if (!current) return status(401, { error: "No signed-in session." });
    return {
      user: current.user,
      organizations: await listOrganizationsForUser(current.user.id),
    };
  });
