# Maintenance planner

Maintenance planning app with a Vite-powered TanStack Start/React frontend and a Bun/Elysia REST API backed by Drizzle and PostgreSQL. The frontend loads session and planning data through the API using TanStack Query. The app starts with an empty plan: administrators configure team members, availability, tasks, groups, and rotations in the UI. `Technical maintenance.xlsx` is not imported or used to seed defaults. New members start with Monday–Friday availability, editable by an administrator.

## Requirements

- Bun 1.4.2
- Docker Compose (for the included PostgreSQL 18.6 service)
- An OIDC identity provider, Better Auth secret, and administrator email allowlist

## Local setup

```sh
cp .env.example .env
# .env.example includes local Keycloak values; replace the Better Auth secret.
docker compose up -d postgres keycloak
bun install
bun run db:push
bun run dev
```

Open <http://localhost:3000>. Vite serves TanStack Start with HMR and proxies `/api` to Elysia at port 3001. Fresh databases have no people or tasks; the first administrator configures the plan in the app.

The example uses host port `15432` to avoid colliding with other local PostgreSQL services. Change `POSTGRES_PORT` and `DATABASE_URL` together if needed.

### Local Keycloak

The Compose stack imports a test realm at <http://localhost:8080>. Sign into the Keycloak admin console with `admin` / `admin`. Keep `BETTER_AUTH_URL=http://localhost:3000`; Keycloak is the OIDC issuer, not the app's auth base URL.

- Realm: `maintenance`
- OIDC client: `maintenance-planner`
- Client secret: `maintenance-local-client-secret`
- Test administrator: `admin@example.com` / `admin123`
- Test team member: `member@example.com` / `member123`
- OIDC discovery: <http://localhost:8080/realms/maintenance/.well-known/openid-configuration>
- App callback: `http://localhost:3000/api/auth/sso/callback/maintenance-oidc`

These credentials are for local development only. Change the Better Auth secret in `.env`. To test a team-member login, create a member with `member@example.com` in the application first. The administrator login is authorized by `ADMIN_EMAILS` without a team entry.

## OIDC configuration

Configure the identity provider to use the redirect URI:

```
${BETTER_AUTH_URL}/api/auth/sso/callback/${OIDC_PROVIDER_ID}
```

The provider must return a verified email claim. Sign-in links a user to a team record only when that verified email exactly matches the roster email. Email is normalized to lowercase for matching. The linked user ID is assigned by the server; client state cannot set or change it. A matching email with an existing Better Auth user is linked during verified SSO. Allowlisted administrator email addresses can sign in without team records. Other authenticated identities need a matching team record to access plan data.

Required environment variables:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URL |
| `BETTER_AUTH_URL` | Public application origin and auth callback base |
| `BETTER_AUTH_SECRET` | Random Better Auth secret (at least 32 characters) |
| `OIDC_PROVIDER_ID` | Stable provider ID used in callback URL |
| `OIDC_ISSUER` | OIDC issuer URL with discovery at `/.well-known/openid-configuration` |
| `OIDC_DOMAIN` | Email domain accepted for SSO discovery/sign-in |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | OIDC client credentials |
| `ADMIN_EMAILS` | Comma-separated administrator email allowlist |

## Authorization

- Signed-in administrators can read and configure the plan, manage the roster and account emails, and change individual assignments.
- Linked team members can read the plan and mark occurrences complete. Team members cannot change member identity or roster email, scheduling policy, absences, or manual assignee overrides.
- `/api/state` reads and writes require an authorized session. The API independently enforces role restrictions and ignores any submitted user-link state.

## Working days and scheduling

Member working days and task scheduled weekdays are configured independently. Automatic coverage considers active roster members who work on the occurrence’s weekday and are not absent. A planned owner’s unavailable day keeps the rotation slot fixed; eligible cover fills only that occurrence. Explicit assignments to an active member on their non-working day remain visible with a warning. When no eligible cover exists, the occurrence is shown as uncovered.

## Commands

- `bun run dev` — apply Drizzle schema and run Vite + Elysia with watch/HMR.
- `bun run build` — build the TanStack Start frontend for Bun with Vite/Nitro.
- `bun run start` — run the Elysia REST API and built TanStack Start service.
- `bun run db:push` — apply the app and Better Auth/SSO schemas to PostgreSQL.
- `bun run db:generate` — generate Drizzle migrations from app and auth schemas.
- `bun run test` — run scheduler tests.
- `bun run test:e2e` — start an isolated PostgreSQL + Keycloak Compose stack, apply schema, run Chromium sign-in/permission tests, then tear the stack down.
- `bun run test:e2e:install` — install Playwright's Chromium browser for E2E tests.
- `bun run lint` / `bun run lint:fix` — check or apply Biome formatting/lint fixes.
- `bun run knip` — find unused dependencies, files, and exports.
- `bun run hooks:install` — install this repository's hk pre-commit hook (requires hk).
- `bun run hooks:validate` — validate `hk.pkl`.
- `hk check --all` — run Biome, type-check, unit tests, and Knip across the repo.
- `bun run typecheck` — type-check the project.

In production, route browser page traffic to port 3000 and `/api/*` traffic to the Elysia server on port 3001 under the same public origin so Better Auth cookies remain same-origin. Configure `API_ORIGIN` as a routable backend URL for Start's server-side API calls when the web and API processes run on separate machines or containers.
