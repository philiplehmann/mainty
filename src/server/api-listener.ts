import { resolve } from "node:path";
import { staticPlugin } from "@elysiajs/static";
import { Elysia } from "elysia";
import { app } from "./api";

const apiPort = Number(process.env.API_PORT ?? process.env.PORT ?? 3001);
const apiHost = process.env.API_HOST ?? "127.0.0.1";

if (process.env.NODE_ENV === "production") {
  // The bundled server runs from another folder than this file (see the
  // Dockerfile), so the image sets CLIENT_DIR.
  const clientDir =
    process.env.CLIENT_DIR ?? resolve(import.meta.dir, "../../dist/client");
  new Elysia()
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
    })
    .listen({
      port: apiPort,
      hostname: process.env.HOST ?? "0.0.0.0",
    });
} else {
  app.listen({ port: apiPort, hostname: apiHost });
}

console.info(`Maintenance API running at http://${apiHost}:${apiPort}`);
