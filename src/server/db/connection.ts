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
