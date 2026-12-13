/**
 * Helpers for the migrate script: one connection holding a session-level
 * advisory lock, and the bookkeeping Drizzle's migrator keeps in
 * `drizzle.__drizzle_migrations`.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { type BunSQLDatabase, drizzle } from "drizzle-orm/bun-sql";
import { readMigrationFiles } from "drizzle-orm/migrator";

// Reads its settings itself rather than from `config.ts`: the migration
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
export const migrationsFolder =
  process.env.MIGRATIONS_FOLDER ??
  fileURLToPath(new URL("../../../drizzle", import.meta.url));
// Arbitrary constant identifying the migration lock for this app.
const migrationLockId = 7_315_220_481;

type MigrationDb = BunSQLDatabase<Record<string, never>>;

export interface MigrationFile {
  tag: string;
  hash: string;
  folderMillis: number;
}

/** The committed migrations, in journal order, with their tags. */
export function migrationFiles(): MigrationFile[] {
  const journal = JSON.parse(
    readFileSync(`${migrationsFolder}/meta/_journal.json`, "utf8"),
  ) as { entries: { tag: string }[] };
  return readMigrationFiles({ migrationsFolder }).map((migration, index) => ({
    tag: journal.entries[index]?.tag ?? `#${index}`,
    hash: migration.hash,
    folderMillis: migration.folderMillis,
  }));
}

/** `created_at` of every migration recorded as applied; empty if none. */
export async function appliedMigrations(db: MigrationDb): Promise<number[]> {
  const [table] = await db.execute<{ exists: boolean }>(
    sql`select to_regclass('drizzle.__drizzle_migrations') is not null as "exists"`,
  );
  if (!table?.exists) return [];
  const rows = await db.execute<{ created_at: string | number }>(
    sql`select created_at from drizzle.__drizzle_migrations`,
  );
  return rows.map((row) => Number(row.created_at));
}

/** Runs `task` on a single connection while holding the migration lock. */
export async function withMigrationLock(
  task: (db: MigrationDb) => Promise<void>,
): Promise<void> {
  // A single connection keeps the advisory lock and the work in one session.
  const db = drizzle({ connection: { url: databaseUrl, max: 1 } });
  try {
    await db.execute(sql`select pg_advisory_lock(${migrationLockId})`);
    try {
      await task(db);
    } finally {
      // Closing the session releases the lock too, so a failed unlock (say,
      // after the connection dropped) must not hide the task's own error.
      await db
        .execute(sql`select pg_advisory_unlock(${migrationLockId})`)
        .catch((error) =>
          console.warn("Releasing the migration lock failed:", error),
        );
    }
  } finally {
    await db.$client.close();
  }
}
