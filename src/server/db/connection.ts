import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import { config } from "../config";
import { authSchema } from "./auth-schema";
import * as appSchema from "./schema";

const { url, poolMax, idleTimeoutSeconds, statementTimeoutMs } =
  config.database;

/** The connection pool; closed on shutdown (see `api-listener.ts`). */
export const sqlClient = new SQL({
  url,
  max: poolMax,
  idleTimeout: idleTimeoutSeconds,
  // A runaway query is cancelled instead of holding a pooled connection.
  connection: { statement_timeout: statementTimeoutMs },
});

export const db = drizzle({
  client: sqlClient,
  schema: { ...appSchema, ...authSchema },
});

/** The database or an open transaction. */
export type Executor =
  typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Bun SQL reports the SQLSTATE as `errno`; Drizzle wraps it in `cause`. */
export function isUniqueViolation(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause)
    if ((cause as { errno?: unknown }).errno === "23505") return true;
  return false;
}
