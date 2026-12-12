# Pinned by digest so a re-pushed tag can't change the build; Renovate bumps both.
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS dependencies
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM dependencies AS build
COPY . .
RUN bun run build && bun run build:server

# The server and migrate script are bundled with their dependencies, so the
# runtime image ships no node_modules (and no dev-only packages that Bun pulls
# in as optional peers, such as drizzle-kit).
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
# The bundles live in server/, one folder less deep than their sources in
# src/server/, so the paths to the SPA and the migrations are set explicitly.
ENV CLIENT_DIR=/app/dist/client
ENV MIGRATIONS_FOLDER=/app/drizzle
COPY --from=build /app/dist/server ./server
COPY --from=build /app/dist/client ./dist/client
COPY --from=build /app/drizzle ./drizzle
EXPOSE 3000
# The official image ships an unprivileged "bun" user; the server needs no root.
USER bun
# /health only checks the process; orchestrators with their own probes (the
# Helm chart, compose.yaml) override this.
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD ["bun", "-e", "fetch(`http://127.0.0.1:${process.env.API_PORT ?? process.env.PORT ?? 3000}/health`).then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["bun", "server/api-listener.js"]
