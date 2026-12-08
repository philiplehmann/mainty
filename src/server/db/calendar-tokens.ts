import { eq } from "drizzle-orm";
import { db } from "./connection";
import { calendarFeeds } from "./schema";

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Buffer.from(bytes).toString("base64url");
}

export async function getOrCreateFeedToken(memberId: string): Promise<string> {
  const [existing] = await db
    .select({ token: calendarFeeds.token })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.memberId, memberId));
  if (existing) return existing.token;
  const token = newToken();
  const [inserted] = await db
    .insert(calendarFeeds)
    .values({ memberId, token })
    .onConflictDoNothing()
    .returning({ token: calendarFeeds.token });
  if (inserted) return inserted.token;
  // Another request created it concurrently.
  const [created] = await db
    .select({ token: calendarFeeds.token })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.memberId, memberId));
  return created.token;
}

/** Replaces the member's token so any previously shared URL stops working. */
export async function rotateFeedToken(memberId: string): Promise<string> {
  const token = newToken();
  await db
    .insert(calendarFeeds)
    .values({ memberId, token })
    .onConflictDoUpdate({
      target: calendarFeeds.memberId,
      set: { token, createdAt: new Date() },
    });
  return token;
}

export async function findMemberIdByToken(
  token: string,
): Promise<string | null> {
  const [row] = await db
    .select({ memberId: calendarFeeds.memberId })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.token, token));
  return row?.memberId ?? null;
}
