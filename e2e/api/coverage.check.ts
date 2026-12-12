import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ApiCall, callLogDir, expect, test } from "./fixtures";

/**
 * Runs after every API spec (the `api-coverage` project depends on `api`) and
 * checks the requests they made against the server's own route table: each
 * route must have been called with a successful (2xx) and a refused (4xx)
 * outcome, so adding an endpoint without API tests fails the run.
 */

type Route = { method: string; path: string };

/** Not part of the planner's API: Better Auth's handler and test helpers. */
const ignored = (route: Route) =>
  route.path === "/*" || route.path.startsWith("/api/test/");

/** Routes that answer every caller, so they have no error to test. */
const cannotFail = new Set([
  "GET /health",
  "GET /ready",
  "GET /api/config",
  "GET /api/session",
]);

function routeTable(): Route[] {
  const script = fileURLToPath(new URL("./list-routes.ts", import.meta.url));
  const output = execFileSync("bun", [script], {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  return (
    JSON.parse(output.trim().split("\n").at(-1) ?? "[]") as Route[]
  ).filter((route) => !ignored(route));
}

function matcher(route: Route) {
  const pattern = route.path
    .split("/")
    .map((segment) =>
      segment.startsWith(":")
        ? "[^/]+"
        : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("/");
  return new RegExp(`^${pattern}$`);
}

function recordedCalls(outputDir: string): ApiCall[] {
  const dir = callLogDir(outputDir);
  return readdirSync(dir).flatMap((file) =>
    readFileSync(join(dir, file), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as ApiCall),
  );
}

test(
  "every API route is tested with success and error responses",
  {
    tag: "@api",
  },
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructuring.
  async ({}, testInfo) => {
    const apiProject = testInfo.config.projects.find(
      (project) => project.name === "api",
    );
    if (!apiProject) throw new Error("The api project is missing.");
    // A path can match several routes (`/time/start` and `/time/:entryId`); the
    // one with the fewest parameters is the route Elysia picks.
    const routes = routeTable()
      .map((route) => ({
        ...route,
        key: `${route.method} ${route.path}`,
        matches: matcher(route),
        params: route.path.split(":").length,
        statuses: new Set<number>(),
      }))
      .sort((left, right) => left.params - right.params);
    for (const call of recordedCalls(apiProject.outputDir)) {
      const route = routes.find(
        (candidate) =>
          candidate.method === call.method && candidate.matches.test(call.path),
      );
      route?.statuses.add(call.status);
    }

    const missing = routes.flatMap((route) => {
      const statuses = [...route.statuses];
      const gaps = [];
      if (!statuses.some((status) => status >= 200 && status < 300))
        gaps.push("a successful (2xx) call");
      if (
        !cannotFail.has(route.key) &&
        !statuses.some((status) => status >= 400 && status < 500)
      )
        gaps.push("a refused (4xx) call");
      return gaps.length
        ? [
            `${route.key} needs ${gaps.join(" and ")} (saw ${statuses.join(", ") || "none"})`,
          ]
        : [];
    });
    expect(missing, "API routes without API tests").toEqual([]);
  },
);
