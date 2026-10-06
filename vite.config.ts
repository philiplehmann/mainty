import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import type { Connect } from "vite";
import { defineConfig } from "vite";

const apiOrigin = () => process.env.API_ORIGIN ?? "http://127.0.0.1:3001";

function apiProxy() {
	return {
		name: "maintenance-api-proxy",
		configureServer(server: { middlewares: Connect.Server }) {
			server.middlewares.use((request, response, next) => {
				const path = request.url;
				if (!path?.startsWith("/api/")) return next();

				void (async () => {
					try {
						const headers = new Headers();
						for (const [name, value] of Object.entries(request.headers)) {
							if (
								value !== undefined &&
								name !== "host" &&
								name !== "content-length" &&
								name !== "connection"
							) {
								headers.set(
									name,
									Array.isArray(value) ? value.join(", ") : value,
								);
							}
						}
						const method = request.method ?? "GET";
						const hasBody = method !== "GET" && method !== "HEAD";
						const bodyChunks: Buffer[] = [];
						if (hasBody) {
							for await (const chunk of request)
								bodyChunks.push(Buffer.from(chunk));
						}
						const proxied = await fetch(new URL(path, apiOrigin()), {
							method,
							headers,
							redirect: "manual",
							...(hasBody ? { body: Buffer.concat(bodyChunks) } : {}),
						});
						response.statusCode = proxied.status;
						proxied.headers.forEach((value, name) => {
							if (
								name !== "transfer-encoding" &&
								name !== "connection" &&
								name !== "set-cookie"
							)
								response.setHeader(name, value);
						});
						const cookies = proxied.headers.getSetCookie();
						if (cookies.length) response.setHeader("set-cookie", cookies);
						response.end(Buffer.from(await proxied.arrayBuffer()));
					} catch (error) {
						console.error("Elysia API proxy failed:", error);
						response.statusCode = 502;
						response.setHeader(
							"Content-Type",
							"application/json; charset=utf-8",
						);
						response.end(
							JSON.stringify({ error: "The maintenance API is unavailable." }),
						);
					}
				})();
			});
		},
	};
}

export default defineConfig({
	plugins: [
		apiProxy(),
		tailwindcss(),
		tanstackStart(),
		react(),
		nitro({ preset: "bun" }),
	],
	server: {
		host: "127.0.0.1",
		port: Number(process.env.WEB_PORT ?? 3000),
	},
});
