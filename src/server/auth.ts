import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { sso } from "@better-auth/sso";
import { betterAuth } from "better-auth";
import { normalizeEmail } from "../shared/email";
import { parseGroupsClaim } from "../shared/role-mapping";
import { authSchema } from "./db/auth-schema";
import { db } from "./db/connection";
import { linkRosterEntries } from "./db/organizations";
import { syncUserGroups } from "./db/role-mapping";
import * as appSchema from "./db/schema";

const providerId = process.env.OIDC_PROVIDER_ID ?? "maintenance-oidc";
const oidcClientId = process.env.OIDC_CLIENT_ID;
const oidcClientSecret = process.env.OIDC_CLIENT_SECRET;
const oidcIssuer = process.env.OIDC_ISSUER;
const oidcDiscoveryUrl = process.env.OIDC_DISCOVERY_URL;
const oidcDomain = process.env.OIDC_DOMAIN?.toLowerCase();
/** The ID token or userinfo claim that lists the user's groups. */
const oidcGroupsClaim = process.env.OIDC_GROUPS_CLAIM?.trim() || "groups";

if (
  !process.env.BETTER_AUTH_SECRET ||
  process.env.BETTER_AUTH_SECRET.length < 32
) {
  throw new Error("BETTER_AUTH_SECRET must contain at least 32 characters.");
}

const oidcConfigured = Boolean(
  oidcClientId && oidcClientSecret && oidcIssuer && oidcDomain,
);

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  secret: process.env.BETTER_AUTH_SECRET,
  // Names come from the identity provider. Self-service renames would let anyone
  // pose as a colleague in the audit log, and the app never offers them.
  disabledPaths: ["/update-user"],
  // E2E runs sign in many times from one client; the shared bucket would throttle them.
  rateLimit: { enabled: process.env.PLAYWRIGHT_TEST !== "1" },
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { ...appSchema, ...authSchema },
    transaction: true,
  }),
  trustedOrigins: [
    process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
    ...(oidcIssuer ? [new URL(oidcIssuer).origin] : []),
    ...(oidcDiscoveryUrl ? [new URL(oidcDiscoveryUrl).origin] : []),
  ],
  account: {
    accountLinking: {
      enabled: true,
      disableImplicitLinking: true,
      trustedProviders: [providerId],
      allowDifferentEmails: false,
    },
  },
  plugins: [
    sso({
      // Only the operator-configured provider below may exist; signed-in users
      // must not register their own (that would let them drive server-side
      // requests to endpoints they choose).
      providersLimit: 0,
      defaultSSO:
        oidcConfigured &&
        oidcClientId &&
        oidcClientSecret &&
        oidcIssuer &&
        oidcDomain
          ? [
              {
                providerId,
                domain: oidcDomain,
                oidcConfig: {
                  issuer: oidcIssuer,
                  discoveryEndpoint: `${(oidcDiscoveryUrl ?? oidcIssuer).replace(/\/$/, "")}/.well-known/openid-configuration`,
                  clientId: oidcClientId,
                  clientSecret: oidcClientSecret,
                  pkce: true,
                  scopes: ["openid", "email", "profile"],
                  mapping: { extraFields: { oidcGroups: oidcGroupsClaim } },
                },
              },
            ]
          : [],
      disableImplicitSignUp: true,
      trustEmailVerified: true,
      async resolveUser(input, { database }) {
        try {
          const verifiedEmailClaim =
            input.protocol === "oidc" &&
            input.verifiedIdTokenClaims.email_verified === true &&
            typeof input.verifiedIdTokenClaims.email === "string"
              ? normalizeEmail(input.verifiedIdTokenClaims.email)
              : null;
          const verifiedEmail =
            verifiedEmailClaim ??
            (input.protocol === "oidc" &&
            input.providerUser.emailVerified &&
            input.providerUser.email.trim().length > 0
              ? normalizeEmail(input.providerUser.email)
              : null);
          if (
            input.protocol !== "oidc" ||
            input.providerId !== providerId ||
            (oidcIssuer &&
              input.accountKey.issuer.replace(/\/$/, "") !==
                oidcIssuer.replace(/\/$/, "")) ||
            !verifiedEmail
          ) {
            return {
              action: "reject",
              code: "VERIFIED_EMAIL_REQUIRED",
              message: "Sign in requires a verified OIDC email address.",
            };
          }
          if (normalizeEmail(input.providerUser.email) !== verifiedEmail) {
            return {
              action: "reject",
              code: "OIDC_EMAIL_MISMATCH",
              message:
                "The verified identity email did not match the provider profile email.",
            };
          }
          const email = verifiedEmail;
          if (oidcDomain && email.split("@").at(-1) !== oidcDomain) {
            return {
              action: "reject",
              code: "EMAIL_DOMAIN_NOT_ALLOWED",
              message: "Sign in with an organization email address.",
            };
          }
          // Any verified identity may sign in; organization access is checked per request.
          const existingUser = await database.findOne<{ id: string }>({
            model: "user",
            where: [{ field: "email", value: email, mode: "insensitive" }],
            select: ["id"],
          });
          return existingUser
            ? { action: "link", userId: existingUser.id, profile: "preserve" }
            : { action: "continue" };
        } catch (error) {
          if (process.env.PLAYWRIGHT_TEST === "1") {
            console.error(
              "OIDC user resolution detail:",
              error instanceof Error
                ? `${error.name}: ${error.message}\n${error.stack}`
                : error,
            );
          }
          throw error;
        }
      },
      provisionUserOnEveryLogin: true,
      async provisionUser({ user, userInfo, provider }) {
        if (
          provider.providerId !== providerId ||
          userInfo.emailVerified !== true ||
          typeof userInfo.email !== "string"
        )
          return;
        await linkRosterEntries(user.id, userInfo.email);
        await syncUserGroups(user, parseGroupsClaim(userInfo.oidcGroups));
      },
    }),
  ],
});

export async function getAuthSession(headers: Headers) {
  return auth.api.getSession({ headers });
}

export function isOidcConfigured(): boolean {
  return oidcConfigured;
}

export function getOidcGroupsClaim(): string {
  return oidcGroupsClaim;
}

export function getOidcDomain(): string | null {
  return oidcDomain ?? null;
}
