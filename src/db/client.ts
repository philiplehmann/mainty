import { drizzle } from "drizzle-orm/bun-sql";
import { authSchema } from "./auth-schema";
import * as appSchema from "./schema";

const databaseUrl =
	process.env.DATABASE_URL ??
	"postgres://maintenance:maintenance@localhost:15432/maintenance";

export const db = drizzle(databaseUrl, {
	schema: { ...appSchema, ...authSchema },
});
