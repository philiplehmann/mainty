import { eq, sql } from "drizzle-orm";
import type { Executor } from "./connection";
import { organizations } from "./schema";

/**
 * Marks the organization's plan as changed, so clients holding an older
 * revision reload it and saves based on it are refused as conflicts.
 */
export async function bumpRevision(
  executor: Executor,
  orgId: string,
): Promise<void> {
  await executor
    .update(organizations)
    .set({ revision: sql`${organizations.revision} + 1` })
    .where(eq(organizations.id, orgId));
}
