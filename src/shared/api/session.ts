import { Type } from "@sinclair/typebox";
import type { OrganizationSummary } from "../types";

/** The social logins the server can offer. */
export type SocialProvider = "google" | "microsoft" | "github";

/** `GET /api/config`: what the sign-in page offers. */
export interface ConfigResponse {
  /** Organization identity providers, started with `POST /api/auth/sign-in/sso`. */
  sso: { providerId: string; protocol: "oidc" | "saml" }[];
  /** Started with `POST /api/auth/sign-in/social`. */
  social: SocialProvider[];
  /** Email and password sign-in, sign-up and password reset. */
  password: boolean;
}

/** `GET /api/session`: the signed-in user, or null, and their organizations. */
export interface SessionResponse {
  user: { id: string; name: string; email: string } | null;
  organizations: OrganizationSummary[];
}

/** Better Auth's own minimum and maximum, checked here so the form can say so. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export const SignUpModel = {
  /** `POST /api/sign-up`: emails a link to finish creating the account. */
  request: Type.Object({
    email: Type.String({ minLength: 3, maxLength: 254 }),
  }),
  /** `POST /api/sign-up/complete`: creates the account from the emailed link. */
  complete: Type.Object({
    token: Type.String({ minLength: 1, maxLength: 200 }),
    name: Type.String({ minLength: 1, maxLength: 120 }),
    password: Type.String({
      minLength: PASSWORD_MIN_LENGTH,
      maxLength: PASSWORD_MAX_LENGTH,
    }),
  }),
};

/** `POST /api/sign-up/complete` */
export interface SignUpCompleteResponse {
  email: string;
}
