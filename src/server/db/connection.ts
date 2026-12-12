import { drizzle } from "drizzle-orm/bun-sql";
import { authSchema } from "./auth-schema";
import * as appSchema from "./schema";

const databaseUrl =
  process.env.DATABASE_URL ??
  "postgres://maintenance:maintenance@localhost:15432/maintenance";

export const db = drizzle(databaseUrl, {
  schema: { ...appSchema, ...authSchema },
});

/** The database or an open transaction. */
export type Executor =
  | typeof db
  | Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Bun SQL reports the SQLSTATE as `errno`; Drizzle wraps it in `cause`. */
export function isUniqueViolation(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause)
    if ((cause as { errno?: unknown }).errno === "23505") return true;
  return false;
}
