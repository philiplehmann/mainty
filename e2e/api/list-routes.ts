// Prints the API's routes as JSON, for coverage.check.ts. Building the app
// neither connects to the database nor calls the identity provider, so
// placeholders are enough for the settings it checks on import.
process.env.DATABASE_URL ??= "postgres://routes@127.0.0.1:1/routes";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.BETTER_AUTH_SECRET ??= "route-listing-placeholder-secret-32-chars";

const { app } = await import("../../src/server/api");
console.info(
  JSON.stringify(app.routes.map(({ method, path }) => ({ method, path }))),
);
process.exit(0);

export {};
