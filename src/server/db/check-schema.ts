/**
 * Checks that the migrations in `drizzle/` build exactly the schema in code.
 *
 * Creates two scratch databases on the server in DATABASE_URL: one from the
 * migrations, one straight from `schema.ts` and `auth-schema.ts` (the SQL
 * drizzle-kit would write for an empty database). Then it compares their
 * tables, columns, constraints, indexes and enums as Postgres stores them, so
 * both sides are normalized the same way, and drops both databases.
 *
 * Run with `bun run db:check`; `bun test:e2e` runs it too.
 */
import { fileURLToPath } from "node:url";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { migrate } from "drizzle-orm/bun-sql/migrator";
import { authSchema } from "./auth-schema";
import * as appSchema from "./schema";

const serverUrl = new URL(
  process.env.DATABASE_URL ??
    "postgres://maintenance:maintenance@localhost:15432/maintenance",
);
const migrationsFolder = fileURLToPath(
  new URL("../../../drizzle", import.meta.url),
);
const suffix = `${process.pid}_${Date.now()}`;
const fromMigrations = `schema_check_migrations_${suffix}`;
const fromCode = `schema_check_code_${suffix}`;

function connect(database: string) {
  const url = new URL(serverUrl);
  url.pathname = `/${database}`;
  return drizzle({ connection: { url: url.toString(), max: 1 } });
}
type Db = ReturnType<typeof connect>;

/** The SQL that creates the schema in code on an empty database. */
async function schemaSql(): Promise<string[]> {
  const empty = {
    id: "00000000-0000-0000-0000-000000000000",
    prevId: "",
    version: "7",
    dialect: "postgresql",
    tables: {},
    enums: {},
    schemas: {},
    sequences: {},
    roles: {},
    policies: {},
    views: {},
    _meta: { schemas: {}, tables: {}, columns: {} },
  } as const;
  const current = generateDrizzleJson({ ...appSchema, ...authSchema });
  return generateMigration(empty as never, current);
}

/** One line per column, constraint, index and enum in the public schema. */
async function describe(db: Db): Promise<Set<string>> {
  const queries = [
    sql`select format('column %s.%s %s %s null default %s', table_name, column_name, format_type(a.atttypid, a.atttypmod), case when is_nullable = 'YES' then '' else 'not' end, coalesce(column_default, '-')) as line
      from information_schema.columns c
      join pg_attribute a on a.attrelid = format('%I.%I', c.table_schema, c.table_name)::regclass and a.attname = c.column_name
      where table_schema = 'public'`,
    sql`select format('constraint %s.%s %s', conrelid::regclass, conname, pg_get_constraintdef(oid)) as line
      from pg_constraint where connamespace = 'public'::regnamespace`,
    sql`select format('index %s', indexdef) as line from pg_indexes where schemaname = 'public'`,
    sql`select format('enum %s (%s)', t.typname, string_agg(e.enumlabel, ', ' order by e.enumsortorder)) as line
      from pg_type t join pg_enum e on e.enumtypid = t.oid
      where t.typnamespace = 'public'::regnamespace group by t.typname`,
  ];
  const lines = new Set<string>();
  for (const query of queries)
    for (const row of await db.execute<{ line: string }>(query))
      lines.add(row.line);
  return lines;
}

const admin = connect(serverUrl.pathname.slice(1));
try {
  await admin.execute(sql.raw(`create database "${fromMigrations}"`));
  await admin.execute(sql.raw(`create database "${fromCode}"`));
  const migrated = connect(fromMigrations);
  const generated = connect(fromCode);
  try {
    await migrate(migrated, { migrationsFolder });
    await generated.transaction(async (tx) => {
      for (const statement of await schemaSql())
        await tx.execute(sql.raw(statement));
    });
    const [left, right] = await Promise.all([
      describe(migrated),
      describe(generated),
    ]);
    const onlyMigrations = [...left].filter((line) => !right.has(line));
    const onlyCode = [...right].filter((line) => !left.has(line));
    if (onlyMigrations.length + onlyCode.length > 0) {
      console.error("The migrations don't build the schema in code.");
      for (const line of onlyMigrations.sort())
        console.error(`  only in migrations: ${line}`);
      for (const line of onlyCode.sort())
        console.error(`  only in schema.ts:  ${line}`);
      process.exitCode = 1;
    } else {
      console.log(
        `Migrations match the schema in code (${left.size} objects).`,
      );
    }
  } finally {
    await migrated.$client.close();
    await generated.$client.close();
  }
} catch (error) {
  console.error("Schema check failed:", error);
  process.exitCode = 1;
} finally {
  await admin.execute(sql.raw(`drop database if exists "${fromMigrations}"`));
  await admin.execute(sql.raw(`drop database if exists "${fromCode}"`));
  await admin.$client.close();
}
