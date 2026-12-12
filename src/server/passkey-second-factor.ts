import type { BetterAuthPlugin } from "better-auth";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import { deleteSessionCookie, expireCookie } from "better-auth/cookies";
import { generateRandomString } from "better-auth/crypto";

/**
 * Makes passkeys (Better Auth's passkey plugin) the optional second factor of
 * a password sign-in, rather than a sign-in of their own:
 *
 * - A correct password for an account with passkeys doesn't sign in. It
 *   answers `{ passkeyRequired: true }` and sets a short-lived cookie that
 *   lets the browser ask for that account's passkey.
 * - Passkey authentication needs that cookie, and only accepts a passkey of
 *   the same account; it then creates the session.
 * - Only accounts with a password can register passkeys, and removing one
 *   needs a recent sign-in, like adding one.
 * - Social logins can't sign in to an account with passkeys (see
 *   `validateUserInfo` in auth.ts), or they would skip the second step.
 *
 * Accounts without passkeys sign in with their password alone.
 */

const PENDING_COOKIE = "passkey_pending";
/** Seconds between the password and the passkey. */
const PENDING_MAX_AGE = 300;
const pendingIdentifier = (token: string) => `passkey-pending:${token}`;

const AUTH_OPTIONS = "/passkey/generate-authenticate-options";
const AUTH_VERIFY = "/passkey/verify-authentication";
const REGISTER_OPTIONS = "/passkey/generate-register-options";
const REGISTER_VERIFY = "/passkey/verify-registration";
const DELETE = "/passkey/delete-passkey";
const UPDATE = "/passkey/update-passkey";

type Context = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

async function pending(context: Context) {
  const cookie = context.context.createAuthCookie(PENDING_COOKIE);
  const token = await context.getSignedCookie(
    cookie.name,
    context.context.secret,
  );
  if (!token) return null;
  const record = await context.context.internalAdapter.findVerificationValue(
    pendingIdentifier(token),
  );
  if (!record || record.expiresAt < new Date()) return null;
  return { token, userId: record.value, cookie };
}

async function passkeysOf(context: Context, userId: string) {
  return context.context.adapter.findMany<{
    credentialID: string;
    transports?: string | null;
  }>({ model: "passkey", where: [{ field: "userId", value: userId }] });
}

export function passkeySecondFactor() {
  return {
    id: "passkey-second-factor",
    hooks: {
      before: [
        {
          matcher: (context) =>
            context.path === AUTH_OPTIONS || context.path === AUTH_VERIFY,
          handler: createAuthMiddleware(async (context) => {
            const step = await pending(context);
            if (!step)
              throw new APIError("FORBIDDEN", {
                code: "PASSWORD_FIRST",
                message: "Sign in with your password first.",
              });
            if (context.path !== AUTH_VERIFY) return;
            const body = context.body as { response?: { id?: unknown } };
            const credentialID = body?.response?.id;
            const key =
              typeof credentialID === "string"
                ? await context.context.adapter.findOne<{ userId: string }>({
                    model: "passkey",
                    where: [{ field: "credentialID", value: credentialID }],
                  })
                : null;
            if (key?.userId !== step.userId)
              throw new APIError("UNAUTHORIZED", {
                code: "PASSKEY_NOT_FOR_ACCOUNT",
                message: "That passkey isn't registered for this account.",
              });
          }),
        },
        {
          // Adding one already needs a recent sign-in (the plugin's own
          // check); taking the second factor away needs one too.
          matcher: (context) =>
            context.path === DELETE || context.path === UPDATE,
          handler: createAuthMiddleware(async (context) => {
            const session = await getSessionFromCtx(context);
            // The plugin itself answers a request without a session.
            if (!session) return;
            const { freshAge } = context.context.sessionConfig;
            const age =
              Date.now() - new Date(session.session.createdAt).getTime();
            if (freshAge !== 0 && age >= freshAge * 1000)
              throw new APIError("FORBIDDEN", {
                code: "SESSION_NOT_FRESH",
                message: "Session is not fresh",
              });
          }),
        },
        {
          matcher: (context) =>
            context.path === REGISTER_OPTIONS ||
            context.path === REGISTER_VERIFY,
          handler: createAuthMiddleware(async (context) => {
            const session = await getSessionFromCtx(context);
            // The plugin itself answers a request without a session.
            if (!session) return;
            const accounts = await context.context.internalAdapter.findAccounts(
              session.user.id,
            );
            if (
              !accounts.some((account) => account.providerId === "credential")
            )
              throw new APIError("FORBIDDEN", {
                code: "PASSWORD_ACCOUNTS_ONLY",
                message:
                  "Passkeys protect password sign-in; set a password first.",
              });
          }),
        },
      ],
      after: [
        {
          matcher: (context) => context.path === "/sign-in/email",
          handler: createAuthMiddleware(async (context) => {
            const signedIn = context.context.newSession;
            if (!signedIn) return;
            if (!(await passkeysOf(context, signedIn.user.id)).length) return;
            // Like Better Auth's two-factor plugin: drop the session the
            // password created until the second factor is in.
            deleteSessionCookie(context, true);
            await context.context.internalAdapter.deleteSession(
              signedIn.session.token,
            );
            context.context.setNewSession(null);
            // A new password step replaces an unfinished one.
            const previous = await pending(context);
            if (previous)
              await context.context.internalAdapter.deleteVerificationByIdentifier(
                pendingIdentifier(previous.token),
              );
            const token = generateRandomString(32);
            await context.context.internalAdapter.createVerificationValue({
              identifier: pendingIdentifier(token),
              value: signedIn.user.id,
              expiresAt: new Date(Date.now() + PENDING_MAX_AGE * 1000),
            });
            const cookie = context.context.createAuthCookie(PENDING_COOKIE, {
              maxAge: PENDING_MAX_AGE,
            });
            await context.setSignedCookie(
              cookie.name,
              token,
              context.context.secret,
              cookie.attributes,
            );
            return context.json({ passkeyRequired: true });
          }),
        },
        {
          // Offer only the account's own passkeys, so security keys that
          // don't store the account (non-discoverable) work too.
          matcher: (context) => context.path === AUTH_OPTIONS,
          handler: createAuthMiddleware(async (context) => {
            const options = context.context.returned;
            const step = await pending(context);
            if (
              !step ||
              !options ||
              typeof options !== "object" ||
              options instanceof Response ||
              !("challenge" in options)
            )
              return;
            const keys = await passkeysOf(context, step.userId);
            return context.json({
              ...options,
              allowCredentials: keys.map((key) => ({
                id: key.credentialID,
                type: "public-key",
                transports: key.transports?.split(","),
              })),
            });
          }),
        },
        {
          matcher: (context) => context.path === AUTH_VERIFY,
          handler: createAuthMiddleware(async (context) => {
            if (!context.context.newSession) return;
            const step = await pending(context);
            if (!step) return;
            await context.context.internalAdapter.deleteVerificationByIdentifier(
              pendingIdentifier(step.token),
            );
            expireCookie(context, step.cookie);
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
