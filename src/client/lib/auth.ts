import {
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from "@simplewebauthn/browser";
import type {
  ConfigResponse,
  SignUpCompleteResponse,
  SocialProvider,
} from "../../shared/api/session";

/*
 * Sign-in calls. Most go to Better Auth (`/api/auth/*`), which answers errors
 * as `{ message, code }`; sign-up is the app's own (`/api/sign-up`), which
 * answers `{ error }` like the rest of the API.
 */

/** A failed auth call, with Better Auth's error code when it sent one. */
export class AuthError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const result = (await response.json().catch(() => null)) as
    | (T & { message?: string; error?: string; code?: string })
    | null;
  if (!response.ok)
    throw new AuthError(
      result?.error ??
        result?.message ??
        `Request failed (${response.status}).`,
      result?.code,
    );
  return result as T;
}

const post = <T>(path: string, body: unknown) => call<T>(path, body);

export async function fetchAuthConfig(): Promise<ConfigResponse> {
  const response = await fetch("/api/config", { credentials: "include" });
  if (!response.ok) throw new Error("Could not load the sign-in options.");
  return (await response.json()) as ConfigResponse;
}

/** Where a provider sends the browser back to; errors come back as `?error=`. */
const returnTo = { callbackURL: "/", errorCallbackURL: "/" };

/** Starts an OIDC or SAML sign-in and leaves the page. */
export async function startSso(providerId: string): Promise<void> {
  const { url } = await post<{ url?: string }>("/api/auth/sign-in/sso", {
    providerId,
    requestSignUp: true,
    ...returnTo,
  });
  if (!url) throw new Error("Sign-in could not be started.");
  window.location.assign(url);
}

/** Starts a Google, Microsoft or GitHub sign-in and leaves the page. */
export async function startSocial(provider: SocialProvider): Promise<void> {
  const { url } = await post<{ url?: string }>("/api/auth/sign-in/social", {
    provider,
    disableRedirect: true,
    ...returnTo,
  });
  if (!url) throw new Error("Sign-in could not be started.");
  window.location.assign(url);
}

/**
 * Checks the password. For an account with passkeys that isn't a sign-in yet:
 * `passkeyRequired` says to finish with `verifyPasskey`.
 */
export async function signInWithPassword(
  email: string,
  password: string,
): Promise<{ passkeyRequired: boolean }> {
  const result = await post<{ passkeyRequired?: boolean }>(
    "/api/auth/sign-in/email",
    { email, password },
  );
  return { passkeyRequired: result.passkeyRequired === true };
}

/** The browser's own wording when the person cancels or the device refuses. */
function webAuthnMessage(cause: unknown): string {
  if (
    cause instanceof WebAuthnError ||
    (cause instanceof Error && cause.name === "NotAllowedError")
  )
    return "The passkey prompt was closed or timed out. Try again.";
  return cause instanceof Error ? cause.message : "The passkey didn't work.";
}

/** The second step of a password sign-in: asks the browser for a passkey. */
export async function verifyPasskey(): Promise<void> {
  const optionsJSON = await call<PublicKeyCredentialRequestOptionsJSON>(
    "/api/auth/passkey/generate-authenticate-options",
  );
  let response: unknown;
  try {
    response = await startAuthentication({ optionsJSON });
  } catch (cause) {
    throw new Error(webAuthnMessage(cause));
  }
  await post("/api/auth/passkey/verify-authentication", { response });
}

export interface Passkey {
  id: string;
  name?: string | null;
  createdAt?: string | null;
  deviceType: string;
  backedUp: boolean;
}

export function listPasskeys(): Promise<Passkey[]> {
  return call("/api/auth/passkey/list-user-passkeys");
}

/** Registers a passkey on this device or a security key for the signed-in account. */
export async function addPasskey(name: string): Promise<void> {
  const optionsJSON = await call<PublicKeyCredentialCreationOptionsJSON>(
    "/api/auth/passkey/generate-register-options",
  );
  let response: unknown;
  try {
    response = await startRegistration({ optionsJSON });
  } catch (cause) {
    throw new Error(webAuthnMessage(cause));
  }
  await post("/api/auth/passkey/verify-registration", { response, name });
}

export async function deletePasskey(id: string): Promise<void> {
  await post("/api/auth/passkey/delete-passkey", { id });
}

/** Whether the signed-in account has a password (so passkeys apply). */
export async function hasPassword(): Promise<boolean> {
  const accounts = await call<{ providerId: string }[]>(
    "/api/auth/list-accounts",
  );
  return accounts.some((account) => account.providerId === "credential");
}

export async function requestPasswordReset(email: string): Promise<void> {
  await post("/api/auth/request-password-reset", {
    email,
    redirectTo: "/reset-password",
  });
}

export async function resetPassword(
  token: string,
  newPassword: string,
): Promise<void> {
  await post("/api/auth/reset-password", { token, newPassword });
}

export async function requestSignUp(email: string): Promise<void> {
  await post("/api/sign-up", { email });
}

export function completeSignUp(body: {
  token: string;
  name: string;
  password: string;
}): Promise<SignUpCompleteResponse> {
  return post("/api/sign-up/complete", body);
}

const errorMessages: Record<string, string> = {
  use_sso: "Sign in with your organization's single sign-on.",
  email_not_verified: "Your account there has no verified email address.",
  verified_email_required: "Your identity provider sent no verified email.",
  email_domain_not_allowed: "Sign in with an organization email address.",
  oidc_email_mismatch:
    "Your identity provider sent two different email addresses.",
  unverified_account: "An unverified account uses this email address.",
  password_first: "Sign in with your password first.",
  passkey_account: "This account signs in with its password and a passkey.",
  account_not_linked:
    "An account with this email exists, but it can't be joined to this sign-in.",
};

/**
 * Readable text for the `?error=` code a failed provider sign-in redirects
 * back with. Only known codes get their own text: anything else in the URL
 * could have been written by whoever sent the link.
 */
export function signInErrorMessage(code: string): string {
  return (
    errorMessages[code.toLowerCase()] ?? "Sign-in failed. Please try again."
  );
}
