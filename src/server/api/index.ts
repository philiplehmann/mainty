import { sql } from "drizzle-orm";
import { Elysia } from "elysia";
import { auth } from "../auth";
import { db } from "../db/connection";
import { OrganizationNotFoundError } from "../db/repository";
import { log } from "../logger";
import { recordRequest, routeOf, setRouteTemplates } from "../metrics";
import { absences } from "./modules/absences";
import { audit } from "./modules/audit";
import { calendar } from "./modules/calendar";
import { expenses } from "./modules/expenses";
import { files } from "./modules/files";
import { finance } from "./modules/finance";
import { holidays } from "./modules/holidays";
import { integrations } from "./modules/integrations";
import { notifications } from "./modules/notifications";
import { organizations } from "./modules/organizations";
import { projects } from "./modules/projects";
import { session } from "./modules/session";
import { signUp } from "./modules/sign-up";
import { state } from "./modules/state";
import { team } from "./modules/team";
import { time } from "./modules/time";
import { webhooks } from "./modules/webhooks";
import { RequestError } from "./utils/errors";

const requests = new WeakMap<Request, { id: string }>();

let shuttingDown = false;

/**
 * Handles a request with the API and logs and counts it. The status comes
 * from the Response itself: handlers that return their own Response (such as
 * the mounted auth handler's 401s and 429s) don't update Elysia's `set.status`.
 */
export async function handle(request: Request): Promise<Response> {
  const started = performance.now();
  const response = await app.fetch(request);
  const durationMs = performance.now() - started;
  const path = new URL(request.url).pathname;
  recordRequest(
    request.method,
    routeOf(path),
    response.status,
    durationMs / 1000,
  );
  log.info("request", {
    requestId: requests.get(request)?.id,
    method: request.method,
    path,
    status: response.status,
    durationMs: Math.round(durationMs),
  });
  return response;
}

/**
 * Makes /ready answer 503 from now on, so the load balancer stops routing new
 * requests here while the process finishes the ones it has.
 */
export function markShuttingDown(): void {
  shuttingDown = true;
}

export const app = new Elysia()
  .onRequest(({ request, set }) => {
    const id = crypto.randomUUID();
    requests.set(request, { id });
    set.headers["x-request-id"] = id;
  })
  .onError(({ code, error, set, request }) => {
    if (error instanceof OrganizationNotFoundError) {
      set.status = 404;
      return { error: error.message };
    }
    if (error instanceof RequestError) {
      set.status = error.status;
      return { error: error.message };
    }
    // Elysia's default answers schema violations with a 422 and the details.
    if (code === "VALIDATION") return;
    // A thrown `status(...)`, e.g. a failed access check: send it as it is.
    if (typeof code === "number") return;
    log.error("Request failed", {
      requestId: requests.get(request)?.id,
      error,
    });
    set.status = code === "NOT_FOUND" ? 404 : 500;
    // Unexpected errors can carry database or library details; keep them in the log.
    return {
      error: code === "NOT_FOUND" ? "Not found." : "Request failed.",
    };
  })
  .get("/health", () => ({ status: "ok" }))
  .get("/ready", async ({ set }) => {
    if (shuttingDown) {
      set.status = 503;
      return { status: "shutting down" };
    }
    try {
      await db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL statement_timeout = '2000ms'`);
        await tx.execute(sql`SELECT 1`);
      });
      return { status: "ready" };
    } catch {
      set.status = 503;
      return { status: "unavailable" };
    }
  })
  .mount(auth.handler)
  .use(session)
  .use(signUp)
  .use(organizations)
  .use(state)
  .use(team)
  .use(absences)
  .use(holidays)
  .use(calendar)
  .use(time)
  .use(projects)
  .use(integrations)
  .use(webhooks)
  .use(expenses)
  .use(finance)
  .use(files)
  .use(audit)
  .use(notifications);

// The auth handler is mounted as a catch-all (`/*`), but better-auth only
// serves /api/auth/*; label it so, and leave other paths `unmatched`.
setRouteTemplates(
  app.routes.map((route) => (route.path === "/*" ? "/api/auth/*" : route.path)),
);
