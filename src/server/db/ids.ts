import { eq } from "drizzle-orm";
import type { Executor } from "./connection";
import type { expenses, projects, projectTasks, timeEntries } from "./schema";

type WithId =
  | typeof projects
  | typeof projectTasks
  | typeof expenses
  | typeof timeEntries;

/**
 * Whether the ID is used in any organization. Some record IDs come from the
 * client and are unique across organizations.
 */
export async function idTaken(
  executor: Executor,
  table: WithId,
  id: string,
): Promise<boolean> {
  const [row] = await executor
    .select({ id: table.id })
    .from(table)
    .where(eq(table.id, id));
  return Boolean(row);
}
