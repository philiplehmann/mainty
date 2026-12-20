# Pinned by digest so a re-pushed tag can't change the build; Renovate bumps both.
FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS dependencies
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Only what the two builds read, so changes to docs, tests, CI or the chart
# don't invalidate this layer.
FROM dependencies AS build
COPY tsconfig.json vite.config.ts index.html nx.json ./
COPY public ./public
COPY src ./src
RUN NX_DAEMON=false bun run build

# The server and migrate script are bundled with their dependencies, so the
# runtime image ships no node_modules (and no dev-only packages that Bun pulls
# in as optional peers, such as drizzle-kit).
FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS runtime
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
COPY drizzle ./drizzle
EXPOSE 3000
# The official image ships an unprivileged "bun" user; the server needs no root.
USER bun
# /health only checks the process; orchestrators with their own probes (the
# Helm chart, compose.yaml) override this.
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD ["bun", "-e", "fetch(`http://127.0.0.1:${process.env.API_PORT ?? process.env.PORT ?? 3000}/health`).then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["bun", "server/api-listener.js"]
