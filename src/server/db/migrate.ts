/**
 * Applies the committed migrations in `drizzle/` to DATABASE_URL.
 *
 * Shipped in the production image so deployments can run it before the app
 * starts, e.g. as a Kubernetes initContainer or Job: `bun server/db/migrate.js`
 * (the bundled copy of this file, built by `bun run build`, the `build` target of the `backend` Nx project).
 * Safe to run concurrently: a session-level advisory lock serializes runs and
 * later runs find nothing left to apply.
 */
import { migrate } from "drizzle-orm/bun-sql/migrator";
import {
  appliedMigrations,
  migrationFiles,
  migrationsFolder,
  withMigrationLock,
} from "./migration-runner";

try {
  console.log(`Applying migrations from ${migrationsFolder}`);
  await withMigrationLock(async (db) => {
    // Drizzle applies only migrations newer than the newest applied one. A
    // migration dated earlier (say, merged from an older branch) would be
    // skipped without a word, so refuse to run instead.
    const applied = await appliedMigrations(db);
    const newest = Math.max(0, ...applied);
    const skipped = migrationFiles().filter(
      (file) =>
        file.folderMillis <= newest && !applied.includes(file.folderMillis),
    );
    if (skipped.length > 0)
      throw new Error(
        `Migrations ${skipped.map((file) => file.tag).join(", ")} are dated before the newest applied migration and would never run. Give them a later "when" in drizzle/meta/_journal.json.`,
      );
    await migrate(db, { migrationsFolder });
  });
  console.log("Migrations applied");
} catch (error) {
  console.error("Migration failed:", error);
  process.exitCode = 1;
}
