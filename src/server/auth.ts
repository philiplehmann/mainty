import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { passkey } from "@better-auth/passkey";
import { type SSOOptions, type SSOUserResolution, sso } from "@better-auth/sso";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { eq, sql } from "drizzle-orm";
import { normalizeEmail } from "../shared/email";
import { parseGroupsClaim } from "../shared/role-mapping";
import { isAllowedDomain, isSsoEmail, readAuthConfig } from "./auth-config";
import { config } from "./config";
import { authPasskey, authSchema, authUser } from "./db/auth-schema";
import { db } from "./db/connection";
import { linkRosterEntries } from "./db/organizations";
import { syncUserGroups } from "./db/role-mapping";
import * as appSchema from "./db/schema";
import { log } from "./logger";
import { sendMail } from "./mail";
import { passkeySecondFactor } from "./passkey-second-factor";

export const authConfig = readAuthConfig(process.env);
const { oidc, saml, smtp } = authConfig;
const baseURL = config.appUrl;

/** The key both SSO protocols put the user's groups under in `userInfo`. */
const GROUPS_FIELD = "idpGroups";

/** Shown when an SSO-domain address tries a password or a social login. */
export const USE_SSO = "Sign in with your organization's single sign-on.";

/** Whether the account with `email` has passkeys (a second factor). */
async function hasPasskeys(email: string): Promise<boolean> {
  const [row] = await db
    .select({ id: authPasskey.id })
    .from(authPasskey)
    .innerJoin(authUser, eq(authUser.id, authPasskey.userId))
    .where(sql`lower(${authUser.email}) = ${normalizeEmail(email)}`)
    .limit(1);
  return Boolean(row);
}

const reject = (code: string, message: string): SSOUserResolution => ({
  action: "reject",
  code,
  message,
});

/**
 * The verified email of an OIDC or SAML sign-in from one of the configured
 * providers, or a rejection.
 */
function verifiedSsoEmail(
  input: Parameters<NonNullable<SSOOptions["resolveUser"]>>[0],
): string | SSOUserResolution {
  const sameIssuer = (a: string, b: string) =>
    a.replace(/\/$/, "") === b.replace(/\/$/, "");
  if (input.protocol === "oidc") {
    if (
      !oidc ||
      input.providerId !== oidc.providerId ||
      !sameIssuer(input.accountKey.issuer, oidc.issuer)
    )
      return reject(
        "VERIFIED_EMAIL_REQUIRED",
        "Sign in requires a verified OIDC email address.",
      );
    const verifiedEmail =
      input.verifiedIdTokenClaims.email_verified === true &&
      typeof input.verifiedIdTokenClaims.email === "string"
        ? normalizeEmail(input.verifiedIdTokenClaims.email)
        : input.providerUser.emailVerified &&
            input.providerUser.email.trim().length > 0
          ? normalizeEmail(input.providerUser.email)
          : null;
    if (!verifiedEmail)
      return reject(
        "VERIFIED_EMAIL_REQUIRED",
        "Sign in requires a verified OIDC email address.",
      );
    if (normalizeEmail(input.providerUser.email) !== verifiedEmail)
      return reject(
        "OIDC_EMAIL_MISMATCH",
        "The verified identity email did not match the provider profile email.",
      );
    return verifiedEmail;
  }
  // SAML: the assertion is signed by the operator's identity provider, which is
  // authoritative for addresses in its domain.
  if (
    !saml ||
    input.providerId !== saml.providerId ||
    !sameIssuer(input.accountKey.issuer, saml.idpEntityId) ||
    !input.providerUser.email.trim()
  )
    return reject(
      "VERIFIED_EMAIL_REQUIRED",
      "Sign in requires an email address from the SAML identity provider.",
    );
  return normalizeEmail(input.providerUser.email);
}

/** Whether `providerId` is one of the operator-configured SSO providers. */
function isSsoProvider(providerId: string): boolean {
  return providerId === oidc?.providerId || providerId === saml?.providerId;
}

/** The email domain an SSO provider is limited to; none for OIDC without `OIDC_DOMAIN`. */
function ssoDomain(providerId: string): string | undefined {
  if (providerId === oidc?.providerId) return oidc.domain;
  if (providerId === saml?.providerId) return saml.domain;
  return undefined;
}

export const auth = betterAuth({
  baseURL,
  secret: config.authSecret,
  // Names come from the identity provider or sign-up. Self-service renames
  // would let anyone pose as a colleague in the audit log, and the app never
  // offers them. Email changes would bypass roster linking rules, and
  // accounts are only created through the app's own verified sign-up.
  disabledPaths: ["/update-user", "/change-email", "/sign-up/email"],
  // E2E runs sign in many times from one client; the shared bucket would throttle them.
  rateLimit: { enabled: !config.playwrightTest },
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { ...appSchema, ...authSchema },
    transaction: true,
  }),
  trustedOrigins: [
    baseURL,
    ...(oidc ? [new URL(oidc.issuer).origin] : []),
    ...(oidc?.discoveryUrl ? [new URL(oidc.discoveryUrl).origin] : []),
  ],
  account: {
    accountLinking: {
      // A social login joins an existing account only when the provider
      // vouches for the email (Better Auth checks `emailVerified`) and the
      // existing account's email is verified too.
      enabled: true,
      trustedProviders: [],
      allowDifferentEmails: false,
    },
  },
  emailAndPassword: {
    enabled: authConfig.password,
    // Sign-up goes through `/api/sign-up`, which creates the account only once
    // the email link is followed (see api/modules/sign-up).
    disableSignUp: true,
    requireEmailVerification: true,
    revokeSessionsOnPasswordReset: true,
    async sendResetPassword({ user, url }) {
      if (!smtp) return;
      await sendMail(smtp, {
        to: user.email,
        subject: "Reset your Maintenance planner password",
        text: `Someone asked to reset the password for ${user.email}.\n\nSet a new password: ${url}\n\nThe link expires in one hour. If it wasn't you, ignore this email.`,
      });
    },
  },
  socialProviders: authConfig.social,
  user: {
    // Social logins and password sign-up: the email must be proven, and in an
    // allowed domain. OIDC and SAML are checked in `resolveUser` below.
    async validateUserInfo({ user, source }) {
      if (source.method !== "oauth" && source.method !== "email-password")
        return;
      if (typeof user.email === "string" && isSsoEmail(user.email, authConfig))
        return { error: "use_sso", errorDescription: USE_SSO };
      // A social login would skip the passkey step of a password account.
      if (
        source.method === "oauth" &&
        typeof user.email === "string" &&
        (await hasPasskeys(user.email))
      )
        return {
          error: "passkey_account",
          errorDescription:
            "This account signs in with its password and a passkey.",
        };
      if (source.action === "sign-in") return;
      if (user.emailVerified !== true)
        return {
          error: "email_not_verified",
          errorDescription: "Your account there has no verified email address.",
        };
      if (
        typeof user.email !== "string" ||
        !isAllowedDomain(user.email, authConfig.allowedDomains)
      )
        return {
          error: "email_domain_not_allowed",
          errorDescription: "Sign in with an organization email address.",
        };
    },
  },
  hooks: {
    // Password sign-in and reset for SSO-domain addresses; see `isSsoEmail`.
    before: createAuthMiddleware(async (context) => {
      if (
        context.path !== "/sign-in/email" &&
        context.path !== "/request-password-reset"
      )
        return;
      const email: unknown = context.body?.email;
      if (typeof email === "string" && isSsoEmail(email, authConfig))
        throw new APIError("FORBIDDEN", { code: "USE_SSO", message: USE_SSO });
    }),
  },
  databaseHooks: {
    user: {
      create: {
        async before(user, context) {
          // SAML assertions carry no verified flag; `resolveUser` has already
          // checked the issuer and domain.
          if (saml && context?.path.startsWith("/sso/saml2/sp/acs"))
            return { data: { ...user, emailVerified: true } };
          // Every account must own its email: an unverified one could later be
          // merged with the real owner's SSO sign-in.
          if (user.emailVerified !== true) return false;
        },
      },
    },
  },
  plugins: [
    // Passkeys: the optional second factor of password sign-in.
    ...(authConfig.password
      ? [
          passkey({
            rpID: new URL(baseURL).hostname,
            rpName: "Maintenance planner",
            origin: new URL(baseURL).origin,
          }),
          passkeySecondFactor(),
        ]
      : []),
    sso({
      // Only the operator-configured providers below may exist; signed-in
      // users must not register their own (that would let them drive
      // server-side requests to endpoints they choose).
      providersLimit: 0,
      defaultSSO: [
        ...(oidc
          ? [
              {
                providerId: oidc.providerId,
                // The app starts SSO by provider ID, never by email domain.
                // Better Auth parses an empty domain as none: it matches no
                // email, so it neither selects this provider nor trusts it.
                domain: oidc.domain ?? "",
                oidcConfig: {
                  issuer: oidc.issuer,
                  discoveryEndpoint: `${(oidc.discoveryUrl ?? oidc.issuer).replace(/\/$/, "")}/.well-known/openid-configuration`,
                  clientId: oidc.clientId,
                  clientSecret: oidc.clientSecret,
                  pkce: true,
                  scopes: ["openid", "email", "profile"],
                  mapping: {
                    extraFields: { [GROUPS_FIELD]: oidc.groupsClaim },
                  },
                },
              },
            ]
          : []),
        ...(saml
          ? [
              {
                providerId: saml.providerId,
                domain: saml.domain,
                samlConfig: {
                  issuer:
                    saml.spEntityId ??
                    `${baseURL}/api/auth/sso/saml2/sp/metadata?providerId=${encodeURIComponent(saml.providerId)}`,
                  entryPoint: saml.entryPoint,
                  cert: saml.idpCert,
                  callbackUrl: "/",
                  idpMetadata: {
                    entityID: saml.idpEntityId,
                    cert: saml.idpCert,
                    singleSignOnService: [
                      {
                        Binding:
                          "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
                        Location: saml.entryPoint,
                      },
                    ],
                  },
                  wantAssertionsSigned: true,
                  identifierFormat:
                    "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress",
                  mapping: {
                    email: saml.emailAttribute,
                    extraFields: { [GROUPS_FIELD]: saml.groupsAttribute },
                  },
                },
              },
            ]
          : []),
      ],
      trustEmailVerified: true,
      async resolveUser(input, { database }) {
        try {
          const email = verifiedSsoEmail(input);
          if (typeof email !== "string") return email;
          const domain = ssoDomain(input.providerId);
          const emailDomain = email.split("@").at(-1);
          // A provider without a domain (OIDC without `OIDC_DOMAIN`) still may
          // not vouch for addresses another SSO provider is responsible for.
          if (
            (domain && emailDomain !== domain) ||
            (!domain && isSsoEmail(email, authConfig))
          )
            return reject(
              "EMAIL_DOMAIN_NOT_ALLOWED",
              "Sign in with an organization email address.",
            );
          // Any verified identity may sign in; organization access is checked per request.
          const existingUser = await database.findOne<{
            id: string;
            emailVerified: boolean;
          }>({
            model: "user",
            where: [{ field: "email", value: email, mode: "insensitive" }],
            select: ["id", "emailVerified"],
          });
          if (!existingUser) return { action: "continue" };
          // OIDC without a domain may present the email of a password account;
          // joining it would skip that account's passkey step.
          if (await hasPasskeys(email))
            return reject(
              "PASSKEY_ACCOUNT",
              "This account signs in with its password and a passkey.",
            );
          // Accounts are only ever created verified; never join one that isn't.
          if (!existingUser.emailVerified)
            return reject(
              "UNVERIFIED_ACCOUNT",
              "An unverified account uses this email address.",
            );
          // Email addresses can be reassigned (a recycled mailbox, a renamed
          // colleague), the IdP subject can't: an account already bound to
          // another subject of this provider is not handed to a new one.
          const bound = await database.findMany<{ accountId: string }>({
            model: "account",
            where: [
              { field: "userId", value: existingUser.id },
              { field: "providerId", value: input.providerId },
            ],
          });
          if (
            bound.length > 0 &&
            !bound.some(
              (account) => account.accountId === input.accountKey.accountId,
            )
          )
            return reject(
              "ACCOUNT_BOUND_TO_ANOTHER_IDENTITY",
              "This email address belongs to another sign-in. Ask an administrator for help.",
            );
          return {
            action: "link",
            userId: existingUser.id,
            profile: "preserve",
          };
        } catch (error) {
          if (config.playwrightTest) {
            log.error("SSO user resolution failed", { error });
          }
          throw error;
        }
      },
      provisionUserOnEveryLogin: true,
      async provisionUser({ user, userInfo, provider }) {
        if (!isSsoProvider(provider.providerId) || !user.emailVerified) return;
        await linkRosterEntries(user.id, user.email);
        await syncUserGroups(user, parseGroupsClaim(userInfo[GROUPS_FIELD]));
      },
    }),
  ],
});

export async function getAuthSession(headers: Headers) {
  return auth.api.getSession({ headers });
}

/** Whether an identity provider that sends groups (OIDC or SAML) is set up. */
export function isGroupSignInConfigured(): boolean {
  return Boolean(oidc || saml);
}

/** Where the server reads groups from, for the role mapping settings. */
export function getGroupsSource(): string {
  if (oidc && saml && oidc.groupsClaim !== saml.groupsAttribute)
    return `${oidc.groupsClaim} (OIDC) / ${saml.groupsAttribute} (SAML)`;
  return oidc?.groupsClaim ?? saml?.groupsAttribute ?? "groups";
}
