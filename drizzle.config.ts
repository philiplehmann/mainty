import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: ["./src/server/db/schema.ts", "./src/server/db/auth-schema.ts"],
  dialect: "postgresql",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgres://maintenance:maintenance@localhost:15432/maintenance",
  },
  entities: {
    roles: { provider: "postgres" },
  },
});
