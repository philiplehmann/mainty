import { and, eq, lt } from "drizzle-orm";
import { db } from "../../../db/connection";
import { webhookDeliveries } from "../../../db/schema";

/** How long applied deliveries are remembered, and how old one may be. */
const REPLAY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

async function digestOf(body: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(body),
  );
  return Buffer.from(hash).toString("hex");
}

/**
 * Applies a delivery unless it is a replay: a body (and so a signature) that
 * was applied before, or one sent (`sentAt`, if known) before the replay
 * window, whose digest may already be pruned. The delivery is only recorded
 * once it has been applied, so a failed one is applied when the tracker
 * retries it.
 */
export async function applyOnce<T extends object>(
  integrationId: string,
  body: string,
  sentAt: number | null,
  apply: () => Promise<T>,
): Promise<T | { ignored: true }> {
  const now = Date.now();
  if (sentAt !== null && sentAt < now - REPLAY_WINDOW_MS)
    return { ignored: true };
  const digest = await digestOf(body);
  const seen = and(
    eq(webhookDeliveries.integrationId, integrationId),
    eq(webhookDeliveries.digest, digest),
  );
  const [applied] = await db
    .select({ digest: webhookDeliveries.digest })
    .from(webhookDeliveries)
    .where(seen);
  if (applied) return { ignored: true };
  const result = await apply();
  await db
    .delete(webhookDeliveries)
    .where(lt(webhookDeliveries.receivedAt, new Date(now - REPLAY_WINDOW_MS)));
  await db
    .insert(webhookDeliveries)
    .values({ integrationId, digest })
    .onConflictDoNothing();
  return result;
}
