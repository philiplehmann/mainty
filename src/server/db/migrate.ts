/**
 * Applies the committed migrations in `drizzle/` to DATABASE_URL.
 *
 * Shipped in the production image so deployments can run it before the app
 * starts, e.g. as a Kubernetes initContainer or Job: `bun server/db/migrate.js`
 * (the bundled copy of this file, built by `bun run build:server`).
 * Safe to run concurrently: a session-level advisory lock serializes runs and
 * later runs find nothing left to apply.
 */
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { migrate } from "drizzle-orm/bun-sql/migrator";

// Reads its two settings itself rather than from `config.ts`: the migration
// container only gets DATABASE_URL, not the app's secrets.
const databaseUrl =
  process.env.DATABASE_URL ??
  (process.env.NODE_ENV === "production"
    ? undefined
    : "postgres://maintenance:maintenance@localhost:15432/maintenance");
if (!databaseUrl) {
  console.error("DATABASE_URL is required in production.");
  process.exit(1);
}
const migrationsFolder =
  process.env.MIGRATIONS_FOLDER ??
  fileURLToPath(new URL("../../../drizzle", import.meta.url));
// Arbitrary constant identifying the migration lock for this app.
const migrationLockId = 7_315_220_481;

// A single connection keeps the advisory lock and the migrations in one session.
const db = drizzle({ connection: { url: databaseUrl, max: 1 } });

try {
  console.log(`Applying migrations from ${migrationsFolder}`);
  await db.execute(sql`select pg_advisory_lock(${migrationLockId})`);
  try {
    await migrate(db, { migrationsFolder });
  } finally {
    await db.execute(sql`select pg_advisory_unlock(${migrationLockId})`);
  }
  console.log("Migrations applied");
} catch (error) {
  console.error("Migration failed:", error);
  process.exitCode = 1;
} finally {
  await db.$client.close();
}
