# Agent instructions

## Before finishing

Always run these steps before finishing a change, in this order, and fix any failure before moving on:

1. `bun lint`
2. `bun typecheck`
3. `bun knip`
4. `bun test`
5. Review the change with Claude by running the `/code-review` skill on the current diff. Fix the findings that hold up, then rerun steps 1 to 4.
6. `bun test:e2e`

`bun test:e2e` builds the production Docker image and runs Playwright against it, so Docker must be running.

## Project layout

`src/` is split by where code runs (see "Project structure" in the README):

- `src/client/`: the React SPA (TanStack Router and Query, component library in `components/ui/`).
- `src/server/`: the Bun/Elysia API, database layer and auth.
- `src/shared/`: plain TypeScript used by both sides. `src/shared/api/` holds the API contract: request schemas (plain TypeBox, never Elysia's `t`) and response types. See "API contract" in the README.

Biome rejects imports across these boundaries.
