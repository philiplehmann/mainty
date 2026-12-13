/**
 * Checks the committed migrations in `drizzle/`. `drizzle-kit generate` writes
 * a rename or a type change as drop-and-recreate, which loses the data, so every
 * statement that can destroy data must carry a `-- destructive: <why>` comment
 * explaining where the data went (copied by an earlier statement or migration,
 * or genuinely unused).
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { authSchema } from "./auth-schema";
import * as appSchema from "./schema";

const folder = fileURLToPath(new URL("../../../drizzle", import.meta.url));
const journal = JSON.parse(
  readFileSync(`${folder}/meta/_journal.json`, "utf8"),
) as { entries: { idx: number; tag: string; when: number }[] };

const destructivePatterns: [string, RegExp][] = [
  ["DROP TABLE", /\bdrop\s+table\b/i],
  ["DROP COLUMN", /\bdrop\s+column\b/i],
  ["DROP SCHEMA", /\bdrop\s+schema\b/i],
  ["column type change", /\balter\s+column\s+\S+\s+(set\s+data\s+)?type\b/i],
  ["TRUNCATE", /\btruncate\b/i],
  ["DELETE", /\bdelete\s+from\b/i],
];

/** Statements that can destroy data and lack a `-- destructive:` reason. */
function unreviewedDestructiveStatements(migration: string): string[] {
  // Each chunk is one statement plus the comments between it and the previous
  // one, so a reason covers only the statement right below it.
  return migration
    .replaceAll("--> statement-breakpoint", "")
    .split(";")
    .flatMap((statement) => {
      const code = statement.replace(/--.*$/gm, "").trim();
      if (/^\s*--\s*destructive:\s*\S/im.test(statement)) return [];
      return destructivePatterns
        .filter(([, pattern]) => pattern.test(code))
        .map(([label]) => `${label}: ${code.split("\n")[0]};`);
    });
}

describe("migrations", () => {
  test("the journal and the SQL files match", () => {
    const files = readdirSync(folder)
      .filter((name) => name.endsWith(".sql"))
      .map((name) => name.slice(0, -4))
      .sort();
    expect(journal.entries.map((entry) => entry.tag).sort()).toEqual(files);
    expect(journal.entries.map((entry) => entry.idx)).toEqual(
      journal.entries.map((_, index) => index),
    );
  });

  // The migrator skips any migration dated before the newest applied one.
  test("journal dates strictly increase", () => {
    const dates = journal.entries.map((entry) => entry.when);
    expect(dates).toEqual(
      [...new Set(dates)].sort((left, right) => left - right),
    );
  });

  // A schema change without `bun run db:generate` leaves the newest snapshot
  // behind. `bun run db:check` compares the migrations' SQL itself.
  test("the newest snapshot matches the schema in code", async () => {
    const newest = journal.entries.at(-1);
    if (!newest) throw new Error("No migrations");
    const snapshot = JSON.parse(
      readFileSync(
        `${folder}/meta/${String(newest.idx).padStart(4, "0")}_snapshot.json`,
        "utf8",
      ),
    );
    const current = generateDrizzleJson(
      { ...appSchema, ...authSchema },
      snapshot.id,
    );
    expect(await generateMigration(snapshot, current)).toEqual([]);
  });

  test("destructive statements say where the data went", () => {
    const unreviewed = journal.entries.flatMap((entry) =>
      unreviewedDestructiveStatements(
        readFileSync(`${folder}/${entry.tag}.sql`, "utf8"),
      ).map((statement) => `${entry.tag}: ${statement}`),
    );
    expect(unreviewed).toEqual([]);
  });

  test("flags drops without a reason", () => {
    expect(
      unreviewedDestructiveStatements(
        'ALTER TABLE "a" DROP COLUMN "b";--> statement-breakpoint\n-- destructive: copied to "c" above.\nALTER TABLE "a" DROP COLUMN "d";',
      ),
    ).toEqual(['DROP COLUMN: ALTER TABLE "a" DROP COLUMN "b";']);
    expect(
      unreviewedDestructiveStatements(
        'ALTER TABLE "a" ALTER COLUMN "b" SET DATA TYPE integer USING "b"::integer;',
      ),
    ).toHaveLength(1);
    expect(
      unreviewedDestructiveStatements('-- drop table "x" later\nSELECT 1;'),
    ).toEqual([]);
    // A reason covers one statement, not the rest of the chunk.
    expect(
      unreviewedDestructiveStatements(
        '-- destructive: copied to "c".\nALTER TABLE "a" DROP COLUMN "b"; DROP TABLE "x";\n-- destructive: too late.',
      ),
    ).toEqual(['DROP TABLE: DROP TABLE "x";']);
  });
});
