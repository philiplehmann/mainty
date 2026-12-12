import { eq, sql } from "drizzle-orm";
import { randomToken } from "../random";
import { authAccount, authUser, authVerification } from "./auth-schema";
import { db, isUniqueViolation } from "./connection";

/** The verification record behind an emailed sign-up link. */
export const signUpIdentifier = (token: string) => `sign-up:${token}`;

/**
 * Creates a verified password account from a sign-up link, in one
 * transaction: the link is used up only if the account is created, and the
 * account always has its password. Written directly rather than through Better
 * Auth's adapter, whose user validation only runs inside its own endpoints;
 * `allowed` checks what it would (the email domain).
 */
export async function createPasswordAccount({
  token,
  name,
  passwordHash,
  allowed,
}: {
  token: string;
  name: string;
  passwordHash: string;
  /** Whether the link's address may have a password account. */
  allowed: (email: string) => boolean;
}): Promise<
  | { status: "created"; userId: string; email: string }
  | { status: "invalid-link" }
  | { status: "not-allowed" }
  | { status: "taken"; email: string }
> {
  try {
    return await db.transaction(async (tx) => {
      const [link] = await tx
        .delete(authVerification)
        .where(eq(authVerification.identifier, signUpIdentifier(token)))
        .returning({
          email: authVerification.value,
          expiresAt: authVerification.expiresAt,
        });
      if (!link || link.expiresAt < new Date())
        return { status: "invalid-link" as const };
      const { email } = link;
      if (!allowed(email)) return { status: "not-allowed" as const };
      const [existing] = await tx
        .select({ id: authUser.id })
        .from(authUser)
        .where(sql`lower(${authUser.email}) = ${email}`);
      // The link was for a new account; the address has one by now.
      if (existing) return { status: "taken" as const, email };
      const userId = randomToken(18);
      await tx
        .insert(authUser)
        .values({ id: userId, name, email, emailVerified: true });
      await tx.insert(authAccount).values({
        id: randomToken(18),
        userId,
        providerId: "credential",
        accountId: userId,
        password: passwordHash,
      });
      return { status: "created" as const, userId, email };
    });
  } catch (error) {
    // Someone else took the address between the check and the insert.
    if (isUniqueViolation(error)) return { status: "invalid-link" };
    throw error;
  }
}
