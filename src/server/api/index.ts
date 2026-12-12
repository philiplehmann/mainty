import { sql } from "drizzle-orm";
import { Elysia, StatusMap } from "elysia";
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

const requests = new WeakMap<Request, { id: string; started: number }>();

let shuttingDown = false;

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
    requests.set(request, { id, started: performance.now() });
    set.headers["x-request-id"] = id;
  })
  .onAfterResponse(({ request, set }) => {
    const context = requests.get(request);
    const status =
      typeof set.status === "number"
        ? set.status
        : set.status
          ? StatusMap[set.status]
          : 200;
    const durationMs = context ? performance.now() - context.started : 0;
    const path = new URL(request.url).pathname;
    recordRequest(request.method, routeOf(path), status, durationMs / 1000);
    log.info("request", {
      requestId: context?.id,
      method: request.method,
      path,
      status,
      durationMs: Math.round(durationMs),
    });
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

setRouteTemplates(app.routes.map((route) => route.path));
