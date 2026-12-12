import { resolve } from "node:path";
import { staticPlugin } from "@elysiajs/static";
import { Elysia } from "elysia";
import { app } from "./api";
import { appOrigin } from "./api/utils/origin";
import { encryptWebhookSecrets } from "./integrations/connections";

const apiPort = Number(process.env.API_PORT ?? process.env.PORT ?? 3001);
const apiHost = process.env.API_HOST ?? "127.0.0.1";

/**
 * The largest request body the server reads, a little above the largest upload
 * (a 10 MB receipt plus the form around it). Bodies are read before the access
 * checks run, so without a cap anyone could make the server buffer far more.
 */
const maxRequestBodySize = 11 * 1024 * 1024;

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

if (process.env.NODE_ENV === "production") {
  // The bundled server runs from another folder than this file (see the
  // Dockerfile), so the image sets CLIENT_DIR.
  const clientDir =
    process.env.CLIENT_DIR ?? resolve(import.meta.dir, "../../dist/client");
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
  Bun.serve({
    port: apiPort,
    hostname: process.env.HOST ?? "0.0.0.0",
    maxRequestBodySize,
    fetch: async (request) => withSecurityHeaders(await site.handle(request)),
  });
} else {
  app.listen({ port: apiPort, hostname: apiHost, maxRequestBodySize });
}

encryptWebhookSecrets().then(
  (count) => {
    if (count > 0) console.info(`Encrypted ${count} webhook secrets.`);
  },
  (error) => console.error("Encrypting webhook secrets failed:", error),
);

console.info(`Maintenance API running at http://${apiHost}:${apiPort}`);
