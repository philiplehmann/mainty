import { resolve } from "node:path";
import { staticPlugin } from "@elysiajs/static";
import { Elysia } from "elysia";
import { app } from "./api-server";

const apiPort = Number(process.env.API_PORT ?? process.env.PORT ?? 3001);
const apiHost = process.env.API_HOST ?? "127.0.0.1";

if (process.env.NODE_ENV === "production") {
	const clientDir = resolve(import.meta.dir, "../dist/client");
	new Elysia()
		.all("/api", ({ request }) => app.fetch(request))
		.all("/api/*", ({ request }) => app.fetch(request))
		.get("/health", () => ({ status: "ok" }))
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
