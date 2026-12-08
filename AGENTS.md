# Agent instructions

## Before finishing

Always run these checks before finishing a change, in this order, and fix any failure before moving on:

```sh
bun lint
bun typecheck
bun knip
bun test
bun test:e2e
```

`bun test:e2e` builds the production Docker image and runs Playwright against it, so Docker must be running.

## Project layout

`src/` is split by where code runs (see "Project structure" in the README):

- `src/client/`: the React SPA (TanStack Router and Query, component library in `components/ui/`).
- `src/server/`: the Bun/Elysia API, database layer and auth.
- `src/shared/`: plain TypeScript used by both sides.

Biome rejects imports across these boundaries.
