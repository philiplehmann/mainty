FROM oven/bun:1.4.5 AS dependencies
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM dependencies AS build
COPY . .
RUN bun run build && bun run build:server

# The server and migrate script are bundled with their dependencies, so the
# runtime image ships no node_modules (and no dev-only packages that Bun pulls
# in as optional peers, such as drizzle-kit).
FROM oven/bun:1.4.5 AS runtime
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
CMD ["bun", "server/api-listener.js"]
