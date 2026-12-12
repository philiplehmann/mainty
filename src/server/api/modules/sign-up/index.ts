import { Elysia } from "elysia";
import {
  type SignUpCompleteResponse,
  SignUpModel,
} from "../../../../shared/api/session";
import { isEmail, normalizeEmail } from "../../../../shared/email";
import { auth, authConfig, USE_SSO } from "../../../auth";
import { isAllowedDomain, isSsoEmail } from "../../../auth-config";
import { createPasswordAccount, signUpIdentifier } from "../../../db/accounts";
import { linkRosterEntries } from "../../../db/organizations";
import { sendMail } from "../../../mail";
import { randomToken } from "../../../random";

/** How long the emailed sign-up link works. */
const LINK_TTL_MS = 60 * 60 * 1000;
/** Ask again within this time and no second email is sent. */
const RESEND_AFTER_MS = 60 * 1000;

const throttleIdentifier = (email: string) => `sign-up-sent:${email}`;

const accepted = {
  message: "If the address can sign up, a link to finish is on its way.",
};
const disabled = { error: "Password sign-in is not enabled." };
const wrongDomain = { error: "Sign up with an organization email address." };

/** Whether `email` may have a password account at all. */
function domainError(email: string) {
  if (isSsoEmail(email, authConfig)) return { error: USE_SSO };
  if (!isAllowedDomain(email, authConfig.allowedDomains)) return wrongDomain;
  return null;
}

/**
 * Email and password sign-up. No account exists until the emailed link is
 * followed, so nobody can claim an address they don't receive mail at (and
 * later be merged with its owner's other sign-ins). Answers are the same
 * whether or not the address already has an account.
 */
export const signUp = new Elysia({ prefix: "/api/sign-up" })
  .post(
    "",
    async ({ body, status }) => {
      const { smtp } = authConfig;
      if (!authConfig.password || !smtp) return status(404, disabled);
      const email = normalizeEmail(body.email);
      if (!isEmail(email))
        return status(400, { error: "Enter a valid email address." });
      const refused = domainError(email);
      if (refused) return status(403, refused);

      const { internalAdapter, baseURL } = await auth.$context;
      const recent = await internalAdapter.findVerificationValue(
        throttleIdentifier(email),
      );
      if (recent && recent.expiresAt > new Date()) return accepted;

      const site = baseURL.replace(/\/api\/auth$/, "");
      if (await internalAdapter.findUserByEmail(email)) {
        await sendMail(smtp, {
          to: email,
          subject: "You already have a Maintenance planner account",
          text: `Someone asked to sign up with ${email}, which already has an account.\n\nSign in at ${site}/ or use "Forgot password" there to set a new password.\n\nIf it wasn't you, ignore this email.`,
        });
      } else {
        const token = randomToken(32);
        await internalAdapter.createVerificationValue({
          identifier: signUpIdentifier(token),
          value: email,
          expiresAt: new Date(Date.now() + LINK_TTL_MS),
        });
        await sendMail(smtp, {
          to: email,
          subject: "Finish signing up for Maintenance planner",
          text: `Choose your name and password to finish signing up as ${email}:\n\n${site}/sign-up?token=${encodeURIComponent(token)}\n\nThe link expires in one hour. If it wasn't you, ignore this email.`,
        });
      }
      // Only once the email is out, so a failed send can be retried at once.
      await internalAdapter.deleteVerificationByIdentifier(
        throttleIdentifier(email),
      );
      await internalAdapter.createVerificationValue({
        identifier: throttleIdentifier(email),
        value: email,
        expiresAt: new Date(Date.now() + RESEND_AFTER_MS),
      });
      return accepted;
    },
    { body: SignUpModel.request },
  )
  .post(
    "/complete",
    async ({ body, status }) => {
      if (!authConfig.password) return status(404, disabled);
      const name = body.name.trim();
      if (!name) return status(400, { error: "Enter your name." });
      const { password, internalAdapter } = await auth.$context;
      const result = await createPasswordAccount({
        token: body.token,
        name,
        passwordHash: await password.hash(body.password),
        // The rules may have changed since the link was sent.
        allowed: (email) => domainError(email) === null,
      });
      if (result.status === "invalid-link")
        return status(400, {
          error: "This sign-up link has expired or was already used.",
        });
      if (result.status === "taken")
        return status(409, {
          error:
            "An account already uses this email. Sign in, or reset your password.",
        });
      if (result.status === "not-allowed") return status(403, wrongDomain);
      await internalAdapter.deleteVerificationByIdentifier(
        throttleIdentifier(result.email),
      );
      await linkRosterEntries(result.userId, result.email);
      return { email: result.email } satisfies SignUpCompleteResponse;
    },
    { body: SignUpModel.complete },
  );
