import { sql } from "drizzle-orm";
import { Elysia } from "elysia";
import { auth } from "../auth";
import { db } from "../db/connection";
import { OrganizationNotFoundError } from "../db/repository";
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

export const app = new Elysia()
  .onRequest(({ request, set }) => {
    const id = crypto.randomUUID();
    requests.set(request, { id, started: performance.now() });
    set.headers["x-request-id"] = id;
  })
  .onAfterResponse(({ request, set }) => {
    const context = requests.get(request);
    console.info(
      JSON.stringify({
        event: "request",
        requestId: context?.id,
        method: request.method,
        path: new URL(request.url).pathname,
        status: set.status ?? 200,
        durationMs: context
          ? Math.round(performance.now() - context.started)
          : undefined,
      }),
    );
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
    console.error("Request failed:", requests.get(request)?.id, error);
    set.status = code === "NOT_FOUND" ? 404 : 500;
    // Unexpected errors can carry database or library details; keep them in the log.
    return {
      error: code === "NOT_FOUND" ? "Not found." : "Request failed.",
    };
  })
  .get("/health", () => ({ status: "ok" }))
  .get("/ready", async ({ set }) => {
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
