# Maintenance planner

Maintenance planning app with a Vite-built TanStack Router/React SPA and a Bun/Elysia REST API backed by Drizzle and PostgreSQL. The frontend loads session and planning data through the API using TanStack Query. The app starts with an empty plan: administrators configure team members, availability, tasks, groups, and rotations in the UI. `Technical maintenance.xlsx` is not imported or used to seed defaults. New members start with a Monday–Friday, all-day working schedule that an administrator or the member can change.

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

Open <http://localhost:3000>. Vite serves the SPA with HMR and proxies `/api` to the standalone Elysia API on port 3001. Fresh databases have no people or tasks; the first administrator configures the plan in the app.

The example uses host port `15432` to avoid colliding with other local PostgreSQL services. Change `POSTGRES_PORT` and `DATABASE_URL` together if needed.

Host port mappings live in `compose.local.yaml`, not `compose.yaml`. `.env.example` sets `COMPOSE_FILE=compose.yaml:compose.local.yaml` so plain `docker compose` commands include them. Without it, PostgreSQL isn't reachable from the host and `db:push` fails while pulling the schema.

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
| `OIDC_DISCOVERY_URL` | Optional discovery URL override when the issuer URL is not reachable from the app runtime |
| `OIDC_DOMAIN` | Email domain accepted for SSO discovery/sign-in |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | OIDC client credentials |
| `ADMIN_EMAILS` | Comma-separated administrator email allowlist |

## Authorization

- Signed-in administrators can read and configure the plan, manage the roster and account emails, and change individual assignments.
- Linked team members can read the plan, mark occurrences complete, edit their own working schedule, and add, edit, or remove their own absences. Team members cannot change member identity or roster email, scheduling policy, other people's schedules or absences, or manual assignee overrides.
- `/api/state` reads and writes require an authorized session. The API independently enforces role restrictions and ignores any submitted user-link state.

## Availability and scheduling

Each member has a working schedule made of:

- **Repeating patterns** – weekdays, all day or a time window, repeating every 1–52 weeks from a start date, optionally until an end date. Several patterns combine, e.g. Mon–Thu 08:00–17:00 plus Fri 08:00–12:00, or two every-2-weeks patterns one week apart for alternating weeks.
- **Calendar changes** – a working day, a day off, or different hours on a single date. They replace the patterns on that date.

Absences have a reason (holiday, sick, accident, military/civil service, training, parental leave, time off in lieu, other), an inclusive date range and an optional note. They always take precedence over the working schedule and over manual assignments.

Tasks can have an optional due time. A member can take an occurrence when they are active, not absent, and working that day – and, for timed tasks, working at that time. A planned owner who is unavailable keeps the rotation slot; the next available roster member covers only that occurrence, and the plan shows why (for example “Covering for Ada · Sick”). Explicit assignments outside someone's working hours remain visible with a warning. When nobody is available, the occurrence is shown as uncovered.

### Data integrity

The database enforces the same rules as the app, so invalid data cannot be written even outside the API:

- Enums for absence reasons, assignment modes and rotation cycles; native `date`/`time` columns.
- Rosters live in join tables (`task_group_members`, `task_policy_members`) with foreign keys, ordered positions, and a unique constraint that keeps each person in at most one group. A person still on a roster cannot be deleted; a group still used by tasks cannot be deleted.
- Working schedules live in `work_rules` and `work_exceptions`; occurrence records are keyed by task and date with a cascading foreign key to the task.
- Check constraints cover trimmed, length-limited text, lowercase valid emails, weekday sets, repeat intervals, date ranges, time windows, and that grouped tasks carry no policy of their own while standalone tasks carry a complete one. Duplicate weekdays inside an array, and "a roster has at least one person", are enforced by the API only, since Postgres check constraints cannot express them.

Migration `0002` converts existing data (roster arrays, `team_members.working_days`, the former `occurrence_id` key); apply it with `drizzle-kit migrate` on databases that hold data. `db:push` alone drops the old columns without copying them.

## Commands

- `bun run dev` — apply Drizzle schema and run Vite + Elysia with watch/HMR.
- `bun run build` — build the Vite frontend SPA in `dist/client`.
- `bun run start` — build the frontend and run one Elysia process that serves the static SPA and API.
- `docker compose --env-file .env build app` — build the production image containing the frontend and API.
- `docker compose --env-file .env up -d app` — run the built app image with PostgreSQL; configure OIDC and a secure Better Auth secret in `.env` first.
- `bun run db:push` — apply the app and Better Auth/SSO schemas to PostgreSQL.
- `bun run db:generate` — generate Drizzle migrations from app and auth schemas.
- `bun run test` — run scheduler tests.
- `bun run test:e2e` — build and start the production app image with an isolated PostgreSQL + Keycloak Compose stack, apply schema, run Chromium sign-in/permission tests against the image, then tear the stack down.
- `bun run test:e2e:install` — install Playwright's Chromium browser for E2E tests.
- `bun run lint` / `bun run lint:fix` — check or apply Biome formatting/lint fixes.
- `bun run knip` — find unused dependencies, files, and exports.
- `bun run hooks:install` — install this repository's hk pre-commit hook (requires hk).
- `bun run hooks:validate` — validate `hk.pkl`.
- `hk check --all` — run Biome, type-check, unit tests, and Knip across the repo.
- `bun run typecheck` — type-check the project.

Locally, Vite and Elysia run as separate processes for HMR and API service. In the production image, a single Elysia listener serves the built Vite SPA and the API from the same origin. For production Compose deployment, expose the app on port 3000, set the required environment variables in `.env`, and configure your deployment OIDC provider and PostgreSQL service.
