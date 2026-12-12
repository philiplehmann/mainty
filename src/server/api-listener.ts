import { resolve } from "node:path";
import { staticPlugin } from "@elysiajs/static";
import { Elysia } from "elysia";
import { app, markShuttingDown } from "./api";
import { appOrigin } from "./api/utils/origin";
import { config } from "./config";
import { sqlClient } from "./db/connection";
import { encryptWebhookSecrets } from "./integrations/connections";
import { log } from "./logger";
import { metricsText } from "./metrics";

/**
 * The largest request body the server reads, a little above the largest upload
 * (a 10 MB receipt plus the form around it). Bodies are read before the access
 * checks run, so without a cap anyone could make the server buffer far more.
 */
const maxRequestBodySize = 11 * 1024 * 1024;

/**
 * How long shutdown waits for open requests before closing them. With the
 * 5s shutdown delay and up to 5s to close the pool this stays within
 * Kubernetes' default 30s grace period.
 */
const DRAIN_TIMEOUT_MS = 15_000;

/**
 * Headers every production response carries unless a route set its own: the app
 * must not be framed by other sites (clickjacking) or have its types sniffed.
 */
const securityHeaders: Record<string, string> = {
  // The SPA loads only its own scripts and styles and talks only to its API;
  // styles may be inline for components that set them.
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
  ].join("; "),
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  // Behind TLS, browsers must not fall back to plain HTTP (and its cookies).
  ...(appOrigin().startsWith("https://")
    ? { "Strict-Transport-Security": "max-age=31536000" }
    : {}),
};

function withSecurityHeaders(response: Response): Response {
  const secured = new Response(response.body, response);
  for (const [name, value] of Object.entries(securityHeaders))
    if (!secured.headers.has(name)) secured.headers.set(name, value);
  return secured;
}

/** The production site: the API plus the built SPA from the same origin. */
async function productionSite() {
  // The bundled server runs from another folder than this file (see the
  // Dockerfile), so the image sets CLIENT_DIR.
  const clientDir =
    config.clientDir ?? resolve(import.meta.dir, "../../dist/client");
  const site = new Elysia()
    .all("/api", ({ request }) => app.fetch(request))
    .all("/api/*", ({ request }) => app.fetch(request))
    .get("/health", ({ request }) => app.fetch(request))
    .get("/ready", ({ request }) => app.fetch(request))
    .use(
      await staticPlugin({
        assets: resolve(clientDir, "assets"),
        prefix: "/assets",
        alwaysStatic: true,
      }),
    )
    .get("/", () => Bun.file(resolve(clientDir, "index.html")))
    .get("/*", ({ request }) => {
      // GET /* outranks ALL /api/* in Elysia's router, so forward API GETs here.
      if (new URL(request.url).pathname.startsWith("/api")) {
        return app.fetch(request);
      }
      return Bun.file(resolve(clientDir, "index.html"));
    });
  return async (request: Request) =>
    withSecurityHeaders(await site.handle(request));
}

const server = Bun.serve({
  port: config.port,
  hostname: config.host,
  maxRequestBodySize,
  fetch: config.production ? await productionSite() : app.fetch,
});

const metricsServer =
  config.metricsPort === null
    ? null
    : Bun.serve({
        port: config.metricsPort,
        hostname: config.host,
        fetch: (request) =>
          new URL(request.url).pathname === "/metrics"
            ? new Response(metricsText(), {
                headers: {
                  "content-type": "text/plain; version=0.0.4; charset=utf-8",
                },
              })
            : new Response("Not found", { status: 404 }),
      });

log.info("Maintenance API listening", {
  url: server.url.href,
  metrics: metricsServer?.url.href,
});

// In the background, so a slow database doesn't hold up /health. Each row is a
// compare-and-set, so replicas starting together can't encrypt a secret twice.
encryptWebhookSecrets().then(
  (count) => {
    if (count > 0) log.info("Encrypted webhook secrets", { count });
  },
  (error: unknown) => log.error("Encrypting webhook secrets failed", { error }),
);

let stopping = false;

/**
 * Graceful shutdown on SIGTERM (Kubernetes, Docker) and SIGINT (Ctrl-C):
 * report not-ready, give the load balancer `shutdownDelayMs` to stop routing
 * here, let open requests finish, then close the database pool. A second
 * signal exits at once.
 */
async function shutdown(signal: string): Promise<void> {
  if (stopping) {
    // A second Ctrl-C (or signal) doesn't wait for the drain.
    log.warn("Forced exit", { signal });
    process.exit(1);
  }
  stopping = true;
  log.info("Shutting down", { signal });
  markShuttingDown();
  await Bun.sleep(config.shutdownDelayMs);
  const drained = server.stop();
  const timedOut = await Promise.race([
    drained.then(() => false),
    Bun.sleep(DRAIN_TIMEOUT_MS).then(() => true),
  ]);
  if (timedOut) {
    log.warn("Closing requests still open after the drain timeout");
    await server.stop(true);
  }
  await metricsServer?.stop(true);
  await sqlClient.close({ timeout: 5 });
  log.info("Shut down");
  process.exit(0);
}

for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => {
    shutdown(signal).catch((error: unknown) => {
      log.error("Shutdown failed", { error });
      process.exit(1);
    });
  });
