# Maintenance planner

Maintenance planning app with a Vite-built TanStack Router/React SPA and a Bun/Elysia REST API backed by Drizzle and PostgreSQL. The frontend loads session and planning data through the API using TanStack Query. Plans are organized into **organizations**: every team member, task, group, team and absence belongs to exactly one organization, and one login can belong to several organizations with a different role in each. Any signed-in user can create an organization and becomes its owner. A new organization starts with an empty plan: its owner and administrators configure team members, availability, tasks, groups, and rotations in the UI. `Technical maintenance.xlsx` is not imported or used to seed defaults. New members start with a Monday–Friday, all-day working schedule that an administrator or the member can change.

## Requirements

- Bun 1.4.5
- Docker Compose (for the included PostgreSQL 18.6 and Garage S3 services)
- A Better Auth secret and at least one [sign-in method](#sign-in-methods): an OIDC or SAML identity provider, Google, Microsoft or GitHub, or email and password (needs an SMTP server)

## Local setup

```sh
cp .env.example .env
# .env.example includes local Keycloak values; replace the Better Auth secret.
docker compose up -d postgres keycloak garage mailpit
bun install
bun run dev
```

Open <http://localhost:3000>. Vite serves the SPA with HMR and proxies `/api` to the standalone Elysia API on port 3001. Fresh databases have no organizations. After signing in, create one; you become its owner and can add people by email.

The example uses host port `15432` to avoid colliding with other local PostgreSQL services. Change `POSTGRES_PORT` and `DATABASE_URL` together if needed.

Host port mappings live in `compose.local.yaml`, not `compose.yaml`. `.env.example` sets `COMPOSE_FILE=compose.yaml:compose.local.yaml` so plain `docker compose` commands include them. Without it, PostgreSQL isn't reachable from the host and `db:migrate` fails to connect.

Expense receipts, organization logos and member photos are stored in S3-compatible object storage. Compose runs a single-node [Garage](https://garagehq.deuxfleurs.fr/) that creates the `receipts` bucket and access key on start-up; locally it listens on <http://localhost:13900> (`GARAGE_PORT`). The app reads `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`. Without them everything else works, but uploading or opening receipts, logos and photos answers 503. Files are streamed through the API after an access check, so the bucket never needs to be reachable from browsers (see [Files](#files)). Replace the example key, secret and `GARAGE_RPC_SECRET` outside local development.

Sign-up and password reset emails go to a local [Mailpit](https://mailpit.axllent.org/); read them at <http://localhost:8025> (`MAILPIT_PORT`).

### Local Keycloak

The Compose stack imports a test realm at <http://localhost:8080>. Sign into the Keycloak admin console with `admin` / `admin`. Keep `BETTER_AUTH_URL=http://localhost:3000`; Keycloak is the OIDC issuer, not the app's auth base URL.

- Realm: `maintenance`
- OIDC client: `maintenance-planner`
- Client secret: `maintenance-local-client-secret`
- Test administrator: `admin@example.com` / `admin123`
- Test team member: `member@example.com` / `member123`
- Second test team member: `colleague@example.com` / `colleague123`, to check what members see of each other
- Test organization administrator: `manager@example.com` / `manager123`
- Group-role accounts: `groupowner@example.com` / `groupowner123` (group `planner-owners`), `groupadmin@example.com` / `groupadmin123` (group `planner-admins`), `groupmember@example.com` / `groupmember123` (no group). The client sends group names in the `groups` claim.
- SAML client: `maintenance-planner-saml`, signing with a fixed realm key whose certificate is `SAML_IDP_CERT` in `.env.example`. SAML-only test user: `saml@example.com` / `saml123`
- OIDC discovery: <http://localhost:8080/realms/maintenance/.well-known/openid-configuration>
- App callback: `http://localhost:3000/api/auth/sso/callback/maintenance-oidc`

These credentials are for local development only. Change the Better Auth secret in `.env`. Sign in as `admin@example.com` and create an organization. To test a team-member login, add a member with `member@example.com` to that organization; the member then sees it after signing in. Add `manager@example.com` and make them an administrator to test that role.

## Sign-in methods

Each method is turned on by its environment variables, and the sign-in page offers the ones that are set. A method with only some of its variables set stops the server at start-up, naming what's missing. Several can be on at once: an account is identified by its email, so one person can sign in with any of them.

Whatever the method, an account must own its email. OIDC needs a verified email claim; SAML trusts the operator's identity provider for its domain; Google, Microsoft and GitHub must report the email as verified; and a password account only exists once its email link has been followed. A sign-in joins an existing account with the same email only if that account's email is verified too, so nobody can claim someone else's address ahead of them. Any such identity can sign in; what it can see depends on its organization memberships. A roster entry is linked to a user when its email exactly matches the verified email (normalized to lowercase), in every organization that lists that email: at sign-in, and again whenever the app loads the session, so people added after their last sign-in get access without signing in again. A user can be linked to at most one roster entry per organization. The linked user ID is assigned by the server; client state cannot set or change it.

Addresses in `SAML_DOMAIN`, or in `OIDC_DOMAIN` when it is set, sign in through that identity provider only, so its MFA and deprovisioning always apply: they can't sign up or sign in with a password, reset one, or use a social login.

Names come from the identity provider, or are chosen once at sign-up; users can't change them or their email in the app.

### OIDC

Configure the identity provider to use the redirect URI:

```
${BETTER_AUTH_URL}/api/auth/sso/callback/${OIDC_PROVIDER_ID}
```

The provider must return a verified email claim. With `OIDC_DOMAIN` set, that email must be in the domain; without it, the identity provider decides who may sign in. An OIDC sign-in then joins an existing verified account with the same email, such as a password account, so the provider must only mark an email as verified when its user owns it. It still can't sign in addresses in `SAML_DOMAIN`, or accounts that use a password and a passkey.

An account stays bound to the identity provider's subject (the OIDC `sub` or SAML NameID) it first signed in with. If another subject of the same provider later presents the same email address (a recycled mailbox, or a person deleted and recreated in the identity provider), sign-in is refused with `ACCOUNT_BOUND_TO_ANOTHER_IDENTITY`, so a reused address can't take over someone else's account. When the same person really did get a new subject, an operator removes the old binding in the database: `DELETE FROM account WHERE provider_id = '<provider ID>' AND user_id = (SELECT id FROM "user" WHERE email = '<address>');`. Their next sign-in binds the new subject.

### SAML 2.0

Register the app at the identity provider as a service provider:

- Entity ID: `SAML_SP_ENTITY_ID`, or by default the metadata URL `${BETTER_AUTH_URL}/api/auth/sso/saml2/sp/metadata?providerId=${SAML_PROVIDER_ID}`, which also serves the app's metadata
- Assertion consumer service (HTTP-POST): `${BETTER_AUTH_URL}/api/auth/sso/saml2/sp/acs/${SAML_PROVIDER_ID}`
- Assertions must be signed. NameID format: email address.
- Attributes: the email in `email` (or `SAML_EMAIL_ATTRIBUTE`; the NameID is used when it's missing), the name in `givenName` and `surname` or `displayName`, and groups in `groups` (or `SAML_GROUPS_ATTRIBUTE`) for [roles from groups](#roles-from-identity-provider-groups).

Only emails in `SAML_DOMAIN` can sign in.

### Google, Microsoft and GitHub

Create an OAuth app at the provider with the redirect URI `${BETTER_AUTH_URL}/api/auth/callback/google` (or `microsoft`, `github`). Microsoft defaults to work and school accounts (`MICROSOFT_TENANT_ID=organizations`); set your tenant ID to allow only your organization, or `common` to allow personal accounts too. Set `AUTH_ALLOWED_DOMAINS` to limit who can create an account this way. A social login joins an existing account with the same email, for example one created with a password.

### Email and password

`PASSWORD_SIGN_IN=true` needs `SMTP_URL` and `MAIL_FROM`. Signing up asks only for an email and sends a link; the account is created, already verified, when the person follows it and picks a name and a password (8 to 128 characters). Asking again for an address that has an account emails a reminder instead, so the form never tells who has one. *Forgot password* emails a reset link that works for an hour and signs out the account's other sessions. `AUTH_ALLOWED_DOMAINS` limits sign-up to those domains.

#### Passkeys as a second step

Password accounts can add passkeys under *Sign-in security* (`/account`, linked next to *Sign out*): this device's screen lock, a phone or a security key. It's optional and per person. With at least one passkey, the right password doesn't sign in yet: it answers `{ passkeyRequired: true }` and a short-lived cookie (5 minutes) lets the browser ask for one of that account's passkeys, which then creates the session. Passkeys never sign in on their own, and only accounts with a password can add them; SSO and social logins leave extra checks to their provider. An account with passkeys can't sign in with a social login, which would skip the passkey. Adding or removing a passkey needs a sign-in from the last day; the page asks to sign in again otherwise. A password reset doesn't remove passkeys, so someone who reads the person's email still can't get in. Whoever loses all their passkeys needs an operator to delete their rows in the `passkey` table; the page suggests adding a second one. The relying party is the host of `BETTER_AUTH_URL`, so passkeys stop working if the app moves to another domain.

Environment variables:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URL (required in production) |
| `DATABASE_POOL_MAX` | Optional: most database connections per process (default `10`) |
| `DATABASE_IDLE_TIMEOUT_SECONDS` | Optional: seconds before an idle connection closes (default `30`) |
| `DATABASE_STATEMENT_TIMEOUT_MS` | Optional: longest a single SQL statement may run (default `30000`) |
| `BETTER_AUTH_URL` | Public application origin and auth callback base (required in production) |
| `BETTER_AUTH_SECRET` | Random Better Auth secret (at least 32 characters) |
| `OIDC_ISSUER` | OIDC: issuer URL with discovery at `/.well-known/openid-configuration` |
| `OIDC_DOMAIN` | OIDC, optional: limit sign-in to this email domain and make its addresses use OIDC; unset, the identity provider decides who may sign in |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | OIDC: client credentials |
| `OIDC_PROVIDER_ID` | OIDC, optional: stable provider ID used in the callback URL (default `maintenance-oidc`) |
| `OIDC_DISCOVERY_URL` | OIDC, optional: discovery URL override when the issuer URL is not reachable from the app runtime |
| `SAML_DOMAIN` | SAML: email domain accepted for sign-in |
| `SAML_ENTRY_POINT` | SAML: the identity provider's single sign-on URL (HTTP-Redirect) |
| `SAML_IDP_ENTITY_ID` | SAML: the identity provider's entity ID (assertion issuer) |
| `SAML_IDP_CERT` | SAML: the identity provider's signing certificate (PEM; `\n` for line breaks on one line) |
| `SAML_PROVIDER_ID` | SAML, optional: provider ID in the app's SAML URLs (default `maintenance-saml`) |
| `SAML_SP_ENTITY_ID` | SAML, optional: the app's entity ID (default: its metadata URL) |
| `SAML_EMAIL_ATTRIBUTE` / `SAML_GROUPS_ATTRIBUTE` | SAML, optional: attributes holding the email and groups (default `email`, `groups`) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google sign-in |
| `MICROSOFT_CLIENT_ID` / `MICROSOFT_CLIENT_SECRET` | Microsoft sign-in; `MICROSOFT_TENANT_ID` optional (default `organizations`) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | GitHub sign-in |
| `PASSWORD_SIGN_IN` | `true` turns on email and password sign-in |
| `SMTP_URL` / `MAIL_FROM` | Outgoing email for sign-up and password reset, e.g. `smtps://user:pass@smtp.example.com:465` |
| `AUTH_ALLOWED_DOMAINS` | Optional comma-separated email domains that may create an account with a password or a social login (default: any) |
| `INTEGRATION_SECRET` | Key (at least 32 characters) for encrypting GitHub and Jira tokens and webhook secrets. Required in production; elsewhere it defaults to `BETTER_AUTH_SECRET`. Installations that ran without it can set it to their `BETTER_AUTH_SECRET` to keep existing connections |
| `JIRA_ALLOWED_HOSTS` | Optional comma-separated Jira hosts besides `*.atlassian.net` |
| `METRICS_PORT` | Optional: port of a separate listener serving Prometheus metrics at `/metrics` (default: off) |
| `SHUTDOWN_DELAY_MS` | Optional: how long a stopping process keeps serving while `/ready` answers 503 (default `5000` in production, `0` otherwise) |
| `OPENHOLIDAYS_URL` | Optional: the [OpenHolidays API](https://www.openholidaysapi.org) for importing public holidays (default `https://openholidaysapi.org`); `off` leaves only the built-in source |
| `OIDC_GROUPS_CLAIM` | OIDC, optional: ID token or userinfo claim that lists the user's groups (default `groups`); see [Roles from identity provider groups](#roles-from-identity-provider-groups) |

## Authorization

Roles are per organization and stored on the person's roster entry (`team_members.role`):

- **Owner** (one per organization unless groups grant ownership, always active and linked to an account) has every administrator right and can also transfer ownership to another active, signed-in member (the previous owner stays on as administrator) and delete the organization with everything in it. The creator of an organization is its first owner. A linked member's email is locked to their account (unlink to change it), except the owner's: it can be edited while the owner stays linked to the same account.
- **Administrators** can read and configure the plan, choose the organization's [features](#features) (and override them per member), see and correct everyone's time, approve, reject and mark expenses reimbursed, read the audit log, manage the roster and account emails, change individual assignments, rename the organization, manage its expense currencies, and switch other members between administrator and team member.
- **Team members** can read the plan, mark occurrences complete, edit their own working schedule, add, edit, or remove their own absences, track and correct their own time, and submit their own expenses (editable until reimbursed; changing an approved one asks for approval again). They cannot change member identity or roster email, scheduling policy, other people's schedules or absences, or manual assignee overrides.

All plan routes live under `/api/orgs/:org/…`, where `:org` is the organization's slug (the same one as in the browser URL `/o/:org`), and answer 404 to anyone who is not an active member of that organization. Roles and account links are never taken from submitted plan state; they change only through `PUT /api/orgs/:org/members/:memberId/role`, `POST /api/orgs/:org/transfer-ownership`, group-to-role mappings, verified sign-in and administrator unlinking. A person's working schedule, absences, active flag and calendar feed are separate in each organization.
- `/api/state` reads and writes require an authorized session. The API independently enforces role restrictions and ignores any submitted user-link state.

Every route checks in the same order:

1. **Access** from the request alone: sign-in (401), organization membership (404), role or feature (403), and a `memberId` in the path, query or body naming someone else while the caller isn't an administrator (403). These run before the request is validated, so a caller without access gets the 403 even for a malformed body.
2. **Validation**: the schema (422), then the route's own checks of dates, amounts, files and text (400). Free text is trimmed rather than refused for surrounding spaces; only empty or over-long text is refused. IDs are not trimmed.
3. **Lookup**: a record that doesn't exist, or that the caller may not see (another member's time entry or expense), is 404. Only then come refusals that depend on the record (403, e.g. changing a reimbursed expense) or its state (409).

### Features

Not every organization needs everything. Under *Administration → Organization → Features* administrators choose which features the organization uses (`GET`/`PUT /api/orgs/:org/features`):

| Feature | What it includes |
| --- | --- |
| Maintenance plan | *Plan ahead*, *Tasks & groups*, upcoming tasks and task completion |
| Teams | *Teams* and shared absences in calendar feeds |
| Absences | Absence requests and approvals, holiday balances |
| Time tracking | Timers, time entries and overtime |
| Projects | Projects to book time to, and the GitHub and Jira integrations (needs time tracking) |
| Expenses | Expenses, reports, bank details, currencies and finance settings |

Members, member pages, working schedules, the organization settings and the audit log are always there. New and existing organizations start with every feature on.

On a member's page, administrators can override single features for that person: *On* or *Off* instead of the organization's setting (`PUT /api/orgs/:org/members/:memberId/features` with `{ enabled, disabled }`). A person who has a feature turned off doesn't see its pages or navigation, and the API answers its routes with 403; their calendar feed leaves out tasks or absences accordingly. Administrators additionally get every feature that any active member has, so they can review and correct those records. Feature changes are recorded in the audit log.

### Roles from identity provider groups

An owner can let the identity provider decide roles under *Administration → Organization → Roles from identity provider groups* (`GET`/`PUT /api/orgs/:org/role-mapping`). It names an **owner group** and an optional **administrator group**; everyone else on the roster is a team member. Group names must match the values in the groups claim exactly (`OIDC_GROUPS_CLAIM`, default `groups`; an array of strings or a single string), or in the SAML groups attribute (`SAML_GROUPS_ATTRIBUTE`). Groups are recorded at each OIDC or SAML sign-in; signing in with a password or a social login keeps the groups from the person's latest SSO sign-in. For Keycloak, add a *Group Membership* mapper with *Full group path* off, so the claim holds `planner-owners` rather than `/planner-owners`.

- The groups in each sign-in are stored (`user_oidc_groups`) and the person's role is updated in every organization that maps groups, also for roster entries linked later. Removing someone from a group takes effect at their next sign-in.
- While a mapping is set, roles can't be changed in the app: the role and ownership-transfer endpoints answer 409 and the UI hides them. Several people can own the organization if the owner group has several members. An inactive roster entry is at most an administrator.
- Setting or changing the mapping re-applies roles to the whole roster from everyone's latest recorded groups; people who haven't signed in since the groups were first recorded become team members until they do. To avoid locking themselves out, the owner can only save a mapping whose owner group was in their own latest sign-in.
- Clearing the owner group hands roles back to the app; everyone keeps their current role. If groups left several owners, transferring ownership leaves only the new owner.

## Logos and photos

Administrators can upload an organization logo under *Administration → Organization* (`PUT`/`DELETE /api/orgs/:org/logo`). It replaces the default icon in the navigation and appears next to the organization in the organization list.

Each roster entry can have a photo, uploaded on the member's page by the member or an administrator (`PUT`/`DELETE /api/orgs/:org/team/:memberId/avatar`). Photos belong to the roster entry, so someone in several organizations has one per organization. Without a photo, the member's [Gravatar](https://gravatar.com/) is shown, and initials when there is none.

Browsers never contact Gravatar: they load `GET /api/orgs/:org/team/:memberId/gravatar`, and the server fetches the image (by the SHA-256 hash of the address, never the address itself), checks that it is a raster image like an upload, and caches it for an hour. The page therefore needs no outside image source in its content security policy, and Gravatar learns nothing about who is looking. Set `GRAVATAR_URL` to another service with the same interface, or to `off` to show initials only.

## Files

Uploads are handled in one place, `src/server/files.ts`: it checks each file's type from its content and its size, writes it to object storage, records it in the `files` table and deletes it again. Nothing else reads or writes the bucket. A file record holds the storage key, file name, content type, size, the organization, the member it belongs to and who may download it. Records that use a file link to its ID: an organization's logo, a member's photo and an expense's receipt.

| Use | Formats | Size | Who can download it |
| --- | --- | --- | --- |
| Logo, photo | PNG, JPEG, WebP, GIF (no SVG, which can carry scripts) | 2 MB | Everyone in the organization |
| Receipt | PDF, JPEG, PNG, WebP, HEIC | 10 MB | The member who submitted it and administrators, if they have the expenses feature themselves |

Uploads go through the record that uses the file (the logo and photo endpoints above and the expense form), so the file and its link are saved in the same transaction: a failed change removes the new upload, and a replaced or removed file is deleted once the change is saved. Removing a member or an expense, or deleting the organization, deletes their files too.

Every file is downloaded from `GET /api/orgs/:org/files/:fileId`; anyone else gets a 404. Receipts need the viewer's own expenses feature: an administrator who has expenses turned off still sees the expenses other members submit (to review them), but not their receipts. A new upload always gets a new ID, so files everyone may see are cached by browsers, while receipts are never cached. Images are served with a sandboxing content security policy and `nosniff`.

## Availability and scheduling

Each member has a working schedule made of:

- **Repeating patterns** – weekdays, all day or a time window, repeating every 1–52 weeks from a start date, optionally until an end date. Several patterns combine, e.g. Mon–Thu 08:00–17:00 plus Fri 08:00–12:00, or two every-2-weeks patterns one week apart for alternating weeks.
- **Calendar changes** – a working day, a day off, or different hours on a single date. They replace the patterns on that date.

Absences have a reason (holiday, sick, accident, military/civil service, training, parental leave, time off in lieu, other), an inclusive date range and an optional note. They always take precedence over the working schedule and over manual assignments.

Tasks can have an optional due time. A member can take an occurrence when they are active, not absent, and working that day – and, for timed tasks, working at that time. A planned owner who is unavailable keeps the rotation slot; the next available roster member covers only that occurrence, and the plan shows why (for example “Covering for Ada · Sick”). Explicit assignments outside someone's working hours remain visible with a warning. When nobody is available, the occurrence is shown as uncovered.

## Public holidays

Public holidays differ by region, so they are kept per **region** (a holiday calendar), and each member takes the days off of one region, chosen on their page or when editing the region. For example, a team in Switzerland uses the holidays of Aarau and a team in Poland those of Katowice. Administrators manage regions under *People → Public holidays*:

- **Source**: a region can import its holidays from one of two public sources, or be kept entirely by hand.
  - [date-holidays](https://github.com/commenthol/date-holidays) (built in, works offline; data CC BY-SA 4.0): about 200 countries with their states, cantons and provinces, e.g. Switzerland › Aargau. It also lists bank holidays, school holidays and observances, which are not ticked by default.
  - [OpenHolidays API](https://www.openholidaysapi.org) (online, no key; data ODbL): mostly European countries, down to districts and municipalities where holidays differ, e.g. Aargau › Aarau › Aarau. The server fetches it (only the country, region and year are sent) and caches each answer for a day; set `OPENHOLIDAYS_URL` to another instance, or to `off`.
- **Days**: holidays are saved per calendar year. For a year with nothing saved yet, the source's public holidays come ticked; untick the ones that don't apply (in Aargau, for example, Berchtoldstag or the Catholic holidays only apply in some districts) and add days of your own, like a local holiday or a company day off. Each date holds one holiday. Years are saved separately, so next year's import doesn't change this year.
- **Effect**: a public holiday is a day off for the region's members, as if it were a calendar change in their working schedule: they aren't assigned tasks, a holiday absence over it doesn't use up holiday days, and it is paid: the day's share of the weekly contract hours is dropped from the overtime target instead of being spread over the other days. A calendar change in the member's own schedule on that date wins, so someone can still be scheduled to work on a public holiday. Holidays show in the schedule calendar.

Everyone reads the regions with the plan (`holidayCalendars` in `GET /api/orgs/:org/state`; state saves ignore them, and a member's `holidayCalendarId` left out keeps its value). Administrators change them with `POST /api/orgs/:org/holidays` and `PUT`/`DELETE /api/orgs/:org/holidays/:calendarId` (`{ name, source, memberIds }`; `memberIds`, when given, is exactly who uses the region, moving them from other regions) and `PUT /api/orgs/:org/holidays/:calendarId/years/:year` (`{ holidays: [{ date, name, custom }] }`, replacing that year), and browse the sources with `GET /api/orgs/:org/holidays/sources`, `/countries?provider=`, `/regions?provider=&country=` and `/suggestions?provider=&country=&region=&year=`. Every change bumps the plan revision and is recorded in the audit log; deleting a region leaves its members without public holidays.

## Absences and approvals

Absences a team member records are **requests**: they start as *pending* and an administrator approves or rejects them (`POST /api/orgs/:org/absences/:id/review`). Absences an administrator records are approved right away. Changing the dates, hours or reason of an approved or rejected request sends it back to pending; editing only the note keeps the decision. Pending and approved absences reassign tasks, count toward holiday entitlement and appear in calendar feeds (pending ones marked as such); rejected absences are kept for the record but have no effect. Approval fields are always set by the server, never taken from submitted state.

Each absence has a message thread between its owner and the administrators (`GET /api/orgs/:org/absences/messages`, `POST /api/orgs/:org/absences/:id/messages`); a review can include a message. Team members only see threads on their own absences.

In the UI, *Members* lists the roster and each member has a page with their details, role, sign-in, working schedule, teams and holiday balance, plus an *Absences* tab with every absence, its status and its messages. Administrators see all requests, with the number waiting for a decision, under *Absence requests*.

### Notifications

The bell in the header lists what needs someone's attention, newest first (`GET /api/orgs/:org/notifications`):

- **Administrators** see every absence request, expense and request to remove or lower an expense waiting for a decision from someone else. A request counts as new when it's submitted, reopened, resubmitted after a rejection or a change to an approved one, or asks for different dates, hours or reason (`absences.requested_at`, `expenses.submitted_at`). Choosing one opens the absence requests or pending expenses.
- **Everyone** sees decisions on their own requests from the last 14 days: absences approved or rejected, expenses approved, rejected (with the reason) or reimbursed, requests to remove or lower an expense accepted or declined, and by whom. Choosing one opens their absences or expenses.

Items newer than the last time the person opened the bell count as unread; opening it marks them read (`POST /api/orgs/:org/notifications/seen`, stored per roster entry in `notification_reads`).

The app checks every 30 seconds, also in background tabs, and announces new items in the page. Under the bell, *System notifications in this browser* asks for the browser's permission and then shows them as operating-system notifications while the planner is open in a tab; the choice is stored per browser. Each item is announced once per browser, even with several tabs open.

## Time tracking

Members start and stop a timer or add time blocks by hand, each with an optional comment. Entries use the browser's local date and time; a timer that runs past midnight is split at 24:00 (or stopped at midnight if it ran for several days). Entries for one person may not overlap, and each person has at most one running timer.

Entries can be booked to a **project** and one of its **tasks** (from the timer bar, the entry dialog, or *Continue timer* on an earlier entry). Administrators manage projects (name, optional client and description) and their tasks under *Projects*; everyone sees the hours booked to each, administrators for the whole team and members for themselves. Projects and tasks with time can't be deleted: archive a project or mark a task done, after which it takes no new time but keeps what was booked. Time tracking shows a per-project summary for the month, and the CSV export includes project, client, task and issue.

### GitHub and Jira

A task can link to an issue: paste a GitHub issue or pull request URL, `owner/repo#12`, or a Jira URL (`https://site.atlassian.net/browse/OPS-12`). When the project names its issue tracker (a GitHub repository, or a Jira site and project key), `#12`, `12` or `OPS-12` are enough. References are parsed in `src/shared/issues.ts`, and a project links each issue to one task only.

Administrators connect each organization to GitHub and Jira under *Administration → Integrations* (`/api/orgs/:org/integrations`). The token is checked with the tracker, stored encrypted (AES-GCM, key from `INTEGRATION_SECRET`; changing it means reconnecting) and never sent to browsers. A Jira token is only kept when the site and account stay the same. Webhook secrets are encrypted too and can be replaced from the integration page; each signed delivery is applied once, and deliveries older than 30 days are ignored. If a tracker sends two byte-identical deliveries (for example closing, reopening and closing an issue within the same second), the repeat is ignored too; *Sync* brings the task up to date. The first start of a version that encrypts webhook secrets encrypts the existing ones, which earlier versions can't read: replace every replica at once (or expect webhook deliveries to fail until the rollout finishes). GitHub takes a fine-grained token with read access to issues; public repositories also work without a connection. Jira takes the Cloud site, an account email and an API token; the server only calls `*.atlassian.net` sites and hosts listed in `JIRA_ALLOWED_HOSTS` (comma-separated, for Jira Data Center).

With a connection, on a project with an issue tracker:

- **Import issues** lists the tracker's open issues (not pull requests) and adds the chosen ones as tasks named after the issue.
- **Sync** refreshes every linked task's title and status (a closed GitHub issue or a Jira issue in the *Done* category marks the task done; reopening undoes it), imports new open issues when *Import new issues automatically* is on, and retries pending worklogs.
- **Webhooks** keep tasks in step without syncing. The Integrations page shows each connection's webhook URL and secret: in GitHub add a webhook with content type `application/json` and the *Issues* event; in Jira add a WebHook for issue created, updated and deleted. Deliveries are verified with the secret (`X-Hub-Signature-256` from GitHub, `X-Hub-Signature` from Jira) and need no session.
- **Log time in Jira** (Jira projects only): finished time booked to a task linked to an issue on the connected site becomes a worklog on that issue, written by the connected account, with the member's name and comment. The start time uses the connection's time zone. Editing the entry updates the worklog, rebooking or deleting it removes it, and the entry shows whether it was logged; failures are retried by the next sync. Turning the option off stops logging new time but keeps existing worklogs in step.

Changes made by syncs and webhooks appear in the audit log as made by GitHub or Jira. Issues are not created or changed in the trackers, apart from Jira worklogs.

End-to-end tests run a fake GitHub and Jira (`e2e/tracker-mock.ts`, the `tracker-mock` service in `compose.test.yaml`); with `PLAYWRIGHT_TEST=1`, `TRACKER_API_OVERRIDE` sends every tracker call there.

Overtime is measured against the contract: the member's weekly hours are spread over the working days of each week in their schedule, and absences count as worked for the share of the day they cover (a half-day holiday halves that day's target). Balances run from the first tracked day of the year through yesterday, per month and per year. Without weekly hours, only worked time is shown.

### Work-hour reports

*Work hours* (`/o/:org/work-hours`) shows a period of up to a year: hours per day against each day's target, the running overtime balance, hours per project, rule checks and the day-by-day record. Administrators can pick one person or everyone (then also hours per person). Team members only see their own. The same data comes from the API, as JSON for the charts or as a file:

```
GET /api/orgs/:org/time/report?format=json|pdf|xlsx|csv|ics|hr-xml&from=YYYY-MM-DD&to=YYYY-MM-DD[&memberId=…][&rules=ch-arg|de-arbzg|none][&today=YYYY-MM-DD]
```

There is no single international standard for work-hour reports, so the reports follow what working-time law asks records to show and use open formats for the files:

- **Contents.** Swiss law (Art. 46 ArG with Art. 73 ArGV 1) asks for the daily and weekly time actually worked, including overtime, its start and end, and breaks of 30 minutes or more. Records must be kept for at least five years. German law (§ 16 ArbZG as read by the Federal Labour Court, BAG 1 ABR 22/21 of 13 Sept 2022, and § 17 MiLoG) asks for the start, end and duration of each day's work, kept for at least two years. Each day therefore lists its start, end, breaks (gaps of at least 15 minutes between entries; shorter interruptions are not breaks under either law), time worked, target, balance and absences, with a total for each ISO 8601 week.
- **Rule checks.** `rules` picks the law (default Switzerland):

  | | Breaks | Daily rest | Per day | Per week |
  | --- | --- | --- | --- | --- |
  | `ch-arg` | 15 min above 5½ h, 30 min above 7 h, 60 min above 9 h (Art. 15 ArG) | 11 h (Art. 15a ArG) | Within 14 h including breaks (Art. 10 ArG) | 45 h (Art. 9 ArG) |
  | `de-arbzg` | 30 min above 6 h, 45 min above 9 h (§ 4 ArbZG) | 11 h (§ 5 ArbZG) | 10 h (§ 3 ArbZG) | 60 h (§ 3 ArbZG) |

  A shift that runs past midnight is checked as one shift. The weekly limit counts the whole week, also where the period cuts it. The 45-hour Swiss limit applies to industry, office, technical and large retail staff (other staff: 50 h). The checks flag records for review and are not legal advice.
- **Target.** Targets are the contract targets from [overtime](#time-tracking). Days after `today` (the browser's date) have no target yet, so the balance runs up to today. Running timers are left out.

| Format | Standard | Contents |
| --- | --- | --- |
| `pdf` | PDF 1.4, A4 landscape | A working time record per person: the daily table with weekly totals, totals, hours per project, the rule checks with their legal references, the retention period and signature lines for employee and employer |
| `xlsx` | Office Open XML | *Summary* (totals per person as `SUMIFS` formulas over the daily sheet), *Daily*, *Weekly* and *Entries* sheets with real dates and decimal hours |
| `csv` | RFC 4180, UTF-8 with BOM | One row per time entry with ISO 8601 date and duration (`PT7H30M`), project, client, task, issue and stable IDs |
| `ics` | iCalendar (RFC 5545) | Each entry as an event in floating local time, as it was recorded |
| `hr-xml` | HR Open Standards (HR-XML 3) `TimeCard` | Per person: the reported period and an item per entry with start, end, duration and the project as cost allocation. A single person gives an `.xml`, several a ZIP with one time card each |

The files are written without third-party libraries, with the same writers as the expense reports (`src/server/reports/work-hours.ts`). The calculations live in `src/shared/work-hours.ts`.

## Expenses

Members submit an expense with date, amount, currency, a comment and an optional receipt (PDF, JPEG, PNG, WebP or HEIC, up to 10 MB; the type is checked from the file's content). Expenses go from *pending* to *approved* or *rejected* (with a reason) and then *reimbursed*. Only approved expenses can be marked reimbursed; a rejection can be reconsidered, and any decision can be reset to pending. Other steps answer 409. Editing a rejected expense sends it back for review. Members can also change an approved expense until it is reimbursed; any change to it sends it back for approval.

Once an expense is approved, its owner can no longer remove it directly. Instead they **request** a change (`POST /api/orgs/:org/expenses/:id/requests`, withdrawn with `DELETE …/requests/:requestId`), and an administrator accepts or declines it with a reason (`POST …/requests/:requestId/decision`). One request at a time per expense:

- **Approved, not yet paid**: a request to remove it. The expense stays payable until the request is accepted, which deletes it.
- **Reimbursed**: a request to remove it or lower its amount. Accepting records what the person **owes back** (the whole amount still claimed, or the difference). The expense stays reimbursed, with the amount it was paid out, and can't be reset, deleted or have its amount or currency changed while money is owed back on it.

What someone owes back is subtracted from their next transfer in the same currency in the payment file (a transfer that would drop to zero is left out), and settled oldest first when the expenses in it are marked reimbursed. If it can't be offset, an administrator marks it repaid once the money comes back (`POST …/repayments/:repaymentId/repaid`). DATEV, XBRL GL and journal exports book each amount owed back as a reversing posting (debit the payable account, credit the expense account) on the day the request was accepted. Requests and their decisions appear in the [notifications](#notifications).

Administrators choose the currencies members can pick under *Settings* (`PUT /api/orgs/:org/finance/currencies`): CHF, EUR, USD and GBP to start with, plus any other ISO 4217 currency they add. One of them is the default, pre-selected for new expenses. Expenses keep their currency when it's later removed from the list.

Amounts in other currencies get a rough preview in the default currency ("≈ CHF 13.40"), including in the totals. The server fetches the latest reference rates from [Frankfurter](https://frankfurter.dev/) (European Central Bank rates, about 30 currencies, no API key) and caches them for six hours; only the currency code is sent. The preview is never stored, exported or used for reimbursement. Set `EXCHANGE_RATES_URL` to a self-hosted Frankfurter (`…/v1`) or to `off` to turn previews off.

### Reports and integrations

*Create report* on the Expenses page downloads a file for a date range, optionally limited to one status and (for administrators) one person. Team members only get reports of their own expenses; the payment and accounting formats are for administrators. Other tools can request the same files:

```
GET /api/orgs/:org/expenses/report?format=…[&from=YYYY-MM-DD][&to=YYYY-MM-DD][&status=pending|approved|rejected|reimbursed][&memberId=…][&executionDate=YYYY-MM-DD]
```

Reports:

- **Excel (`xlsx`)**: an *Expenses* sheet with real dates and numbers, a frozen, filterable header, and a *Summary* sheet with totals per currency and status as `SUMIFS` formulas, so they follow edits.
- **PDF (`pdf`)**: an A4 landscape list with review notes and the same totals, for approval or filing. It uses the PDF standard fonts, so characters outside Western European scripts print as `?`.
- **CSV (`csv`)**: RFC 4180, UTF-8 with BOM, one row per expense and no total rows, so it imports cleanly. Dates are ISO 8601, amounts use a `.` decimal separator with ISO 4217 currency codes, and each row carries the expense and member IDs as stable keys. Text a spreadsheet would read as a formula is prefixed with `'`.

Payment and accounting files. There is no common open standard for expense claims, so these target the standards of the systems that receive them:

| Format | Standard | Contents |
| --- | --- | --- |
| `pain001` | ISO 20022 `pain.001.001.09` per the [Swiss Payment Standards](https://six-group.com/standards-download-center) SPS 2026 (valid from 14 Nov 2026) | Approved expenses, one transfer per person and currency, for upload to e-banking. CHF to Swiss or Liechtenstein accounts goes as a domestic payment, EUR as SEPA, anything else as a cross-border payment, which needs the payee's BIC. `executionDate` defaults to today. |
| `datev` | [DATEV format](https://developer.datev.de/datev/platform/en/dtvf) posting batch (`EXTF`, version 700, category 21, format version 13) | Approved and reimbursed expenses debiting the expense account against the payable account. Windows-1252, one fiscal year and one currency per file. The expense account must have as many digits as the account length setting, the payable account as many or one more (a creditor account). |
| `xbrl-gl` | [XBRL Global Ledger](https://www.xbrl.org/taxonomy/int/gl/2016-12-01/) 2016-12-01 (core, business and multicurrency modules) | The same postings as a journal: one entry per expense with a debit and a credit line, the member as an employee identifier. |
| `journal` | CSV like the reports | The same postings with debit and credit account, for the import mapping of bexio, Abacus or Banana, which share no import format. |

These files use data that only administrators and the person concerned can see, kept out of the shared plan:

- **Bank details** on each member page (`GET`/`PUT`/`DELETE /api/orgs/:org/members/:memberId/payment-details`): IBAN, optional BIC and postal address. From 14 November 2026 Swiss payment files must give at least the town and country of every payee. Members edit their own, administrators anyone's.
- **Finance settings** under *Settings* (`GET`/`PUT /api/orgs/:org/finance`, administrators): the IBAN reimbursements are paid from and its bank's BIC (without one, the Swiss clearing number inside a CH/LI IBAN is used), the expense and payable ledger accounts, the fiscal year's first month and the DATEV consultant and client numbers and account length. The expense currencies live in the same settings but are changed on their own (`PUT /api/orgs/:org/finance/currencies`, administrators), and every member's session carries them for the expense form.

IBANs are checked (format, length per country and checksum) and QR-IBANs refused. The audit log records changes to both with the IBAN masked (`CH93 …2957`). A file that can't be produced, for example because someone's bank details are missing, is refused with a message saying what to add. The payment file doesn't change any expense: mark them reimbursed once the bank has paid. Expenses in different currencies are booked in their own currency; no exchange rates are applied (the preview above is display only).

All formats are written without third-party libraries (`src/server/reports/`). Tests check them against the reference layouts. `pain.001` and XBRL GL samples were also validated against the official ISO 20022 and XBRL GL schemas during development.

## Audit log

Every change is recorded with who made it and when, in the same transaction as the change: plan saves (members and their region, schedules, groups, tasks, teams, absences, task completion and reassignment, with field-level before/after values), roles, ownership, account links, organization renames and web-address changes, public holiday regions and their days, logos and photos, time entries, projects and project tasks, GitHub and Jira connections, expenses, bank details, finance settings and expense currencies. Administrators read it on the *Audit log* page (`GET /api/orgs/:org/audit`). Entries are never edited or deleted, except together with their organization.

### Data integrity

The database enforces the same rules as the app, so invalid data cannot be written even outside the API:

- Enums for absence reasons, assignment modes and rotation cycles; native `date`/`time` columns.
- `team_members`, `task_groups`, `maintenance_tasks`, `teams` and `absences` carry an `organization_id`; deleting an organization removes its records. Roster emails and account links are unique per organization; the API keeps one owner per organization unless identity provider groups grant ownership to several people. Record IDs are global primary keys: a save is rejected if it uses an ID that belongs to another organization, and every reference (rosters, absences, team memberships, assignee overrides) must point into the same organization's plan. These cross-organization rules are enforced by the API, not by composite foreign keys.
- Rosters live in join tables (`task_group_members`, `task_policy_members`) with foreign keys, ordered positions. A person can be on several group rosters. A person still on a roster cannot be deleted; a group still used by tasks cannot be deleted.
- People with time entries or expenses cannot be removed from the roster (deactivate them instead); deleting an organization also deletes its files from storage.
- Every uploaded file has one row in `files`; logos, photos and receipts link to it (`organizations.logo_file_id`, `team_members.avatar_file_id`, `expenses.receipt_file_id`), and each storage key belongs to exactly one row.
- `integrations` holds at most one GitHub and one Jira connection per organization.
- `projects` and `project_tasks` belong to an organization; a time entry's task requires its project, and the API checks that both belong to the entry's organization and that the task belongs to the project. Project names are unique per organization (case-insensitive) and an issue is linked to at most one task per project.
- `holiday_calendars` belong to an organization and hold their source all or nothing; `public_holidays` holds at most one holiday per calendar and date. A member's `holiday_calendar_id` is cleared when the calendar is deleted, and the API checks that it names a calendar of the same organization.
- Working schedules live in `work_rules` and `work_exceptions`; occurrence records are keyed by task and date with a cascading foreign key to the task.
- Check constraints cover trimmed, length-limited text, lowercase valid emails, weekday sets, repeat intervals, date ranges, time windows, and that grouped tasks carry no policy of their own while standalone tasks carry a complete one. Duplicate weekdays inside an array, and "a roster has at least one person", are enforced by the API only, since Postgres check constraints cannot express them.

Every organization has a URL slug; owners and administrators can change it under *Administration → Organization*, after which links using the old address stop working.

Every database, local ones included, gets its schema from the migrations in `drizzle/`; `bun run dev` applies them before starting. Deployed databases run the same migrations, which ship in the Docker image: run `bun server/db/migrate.js` from the image with the app's `DATABASE_URL` before starting the app, for example as a Kubernetes initContainer or a pre-deploy Job (locally: `bun run db:migrate`). Concurrent runs are serialized with an advisory lock, so one initContainer per replica is safe. A run applies all pending migrations in one transaction, so if one fails, none of that run's migrations stay applied.

```yaml
initContainers:
  - name: migrate
    image: philiplehmann/mainty:<version>
    command: ["bun", "server/db/migrate.js"]
    env:
      - name: DATABASE_URL
        valueFrom: { secretKeyRef: { name: maintenance, key: database-url } }
```

### Writing a migration

Every schema change is a reviewed SQL migration in `drizzle/`; nothing changes the database straight from the schema in code. To write one:

1. Change `src/server/db/schema.ts` (or `auth-schema.ts`).
2. Run `bun run db:generate --name <what-changed>`. It writes `drizzle/<nnnn>_<what-changed>.sql` and a snapshot in `drizzle/meta/`. Commit both; the snapshot is what the next `db:generate` diffs against.
3. Read the generated SQL and rewrite anything that would lose data. Drizzle writes a rename as drop-and-add unless you pick "rename" at its prompt, and it changes column types in place. Typical fixes:
   - Rename: `ALTER TABLE "t" RENAME COLUMN "old" TO "new";` instead of `DROP COLUMN` plus `ADD COLUMN`.
   - New required column: add it with a default, or nullable, then backfill with `UPDATE`, then `SET NOT NULL`.
   - Type change: `ALTER COLUMN ... SET DATA TYPE ... USING <conversion>`, or add a new column, copy, and drop the old one.
   - Moving data to another table: `INSERT ... SELECT` before the drop (see `0009_central-files.sql`), and drop the old columns in a later migration once the release that reads them is gone (`0010_drop-receipt-columns.sql`).
4. Put a `-- destructive: <where the data went>` comment directly above every statement that drops a table or column, changes a column type, truncates or deletes rows. `bun test` fails on any such statement without one.
5. Keep the schema compatible with the previous release: during a rolling upgrade the old pods keep running against the new schema.
6. Run `bun run db:check`. It builds one scratch database from the migrations and one straight from the schema in code, compares their columns, constraints, indexes and enums, and lists every difference; `bun test:e2e` runs it too. `bun test` checks the faster half: that the newest snapshot matches the schema, so no `db:generate` was forgotten.
7. Run `bun run db:migrate` against a copy of real data before merging.

Don't change the statements of a migration that is on `main`: databases that already applied it won't run it again (adding a comment is harmless). Add a new one instead. The migrator also skips a migration dated before the newest applied one, so `migrate` refuses to run if the journal has one (rebase onto `main` and regenerate instead of merging an older migration).

## Project structure

`src/` is split by where the code runs:

- `src/client/` is the React SPA that Vite builds: `main.tsx`, the router, `routes/`, `views/`, `components/` (with the component library in `components/ui/`), `org/` (the organization shell, context and route guards) and `lib/` (API calls, queries and search-param helpers).
- `src/server/` is the Bun/Elysia process: `api-listener.ts`, the API in `api/`, the database layer in `db/`, Better Auth, file storage (`files.ts`), the audit diff and the iCal feed.
- `src/shared/` is plain TypeScript that both sides use: the domain types, the API contract in `api/`, dates and formats, availability, the scheduler, timesheets, absence review rules and slugs. It must not depend on the browser, on Bun or on the database.

Biome enforces these boundaries with `noRestrictedImports`: the client can't import from `server/`, the server can't import from `client/`, and `shared/` imports only shared code. Unit tests sit next to the code they test.

Each folder is also an [Nx](https://nx.dev) project, defined in its `project.json`: `frontend` (`src/client/`), `backend` (`src/server/`) and `shared` (`src/shared/`). Nx sees from the imports that `frontend` and `backend` depend on `shared`, caches build and test results in `.nx/`, and runs only what a change affects with `bunx nx affected -t test`. The targets:

| Target | `frontend` | `backend` | `shared` |
| --- | --- | --- | --- |
| `build` | `vite build` into `dist/client` | [`@riwi/bun:build`](https://github.com/philiplehmann/container/tree/main/libs/bun): bundles `api-listener.ts` and `db/migrate.ts` with their dependencies into `dist/server` | |
| `serve` | Vite dev server with HMR | `@riwi/bun:serve`: the API with `bun --watch` | |
| `test` | `@riwi/bun:test` | `@riwi/bun:test` | `@riwi/bun:test` |

Run one with e.g. `bunx nx build backend` or `bunx nx test frontend`. Tests run from the repository root, so they get the preloads in `bunfig.toml`.

## UI components

Pages are built only from the component library in `src/client/components/ui/` (imported from `src/client/components/ui`); its `index.ts` lists every component by purpose. Every page in an organization has the same shape:

- `PageHeader` (eyebrow, title, one-sentence subtitle, main actions on the right), then optionally a `StatGrid` of `Stat`s and a `Toolbar` with filters.
- The content: `Columns` (main content left, related settings or summaries in the aside) or a `Stack` of `Panel`s and `ListSection`s.
- Records in lists are `Card`s with a `CardHeader` (title, badges, icon-button actions) and an optional `CardFooter`; status and categories are `Badge`s with a semantic tone.
- Forms use `FormGrid` with `Field`/`FieldGroup` around `Input`, `Select`, `Textarea`, `Checkbox` and friends, and end in `FormActions`; dialogs are `Modal`s.
- Screens outside an organization (sign-in, organization picker, not found) use `CenteredCard`.

Forms are [TanStack Form](https://tanstack.com/form) forms built with `useAppForm` from `src/client/lib/app-form.tsx`, whose field components (`TextField`, `SelectField`, `CheckboxField`, …) bind the library's controls to the form. Values live in typed form state; a pure `xFromForm(values)` builds the request body, and `schemaValidator` checks that body against the route's shared schema (see "API contract") plus the form's own rules (`check`), so each field shows the server's rules under it once the user left it or tried to submit. Use `<form noValidate onSubmit={submitForm(form)}>` rather than HTML `required`/`maxLength`; `submitForm` re-checks before submitting and ignores double submits. Custom controls (pickers, ranges) are wired with `form.Field` and show errors with `shownError`.

Add a component to the library when a pattern repeats instead of styling raw elements in a page; only purpose-built widgets such as the calendar day cells and the plan's day columns style their own markup.

## Routing

Pages are TanStack Router file routes in `src/client/routes/` (`routeTree.gen.ts` is generated by the Vite plugin). The router, not the components, decides what loads and who may see a page:

- `/o/$slug` loads the organization in `beforeLoad` through TanStack Query (`src/client/lib/queries.ts`) and puts the `viewer` into the route context. A 401 redirects to sign-in; other failures show the route's `errorComponent`.
- Child routes check access in `beforeLoad`: administrator pages use `requireAdmin` from `src/client/org/guards.ts`, and `/absences` sends team members to their own absences. After a role change the app calls `router.invalidate()` so the checks run again.
- Filters and the selected week or month are search params, validated in each route's `validateSearch` with the helpers in `src/client/lib/search.ts`. Views read them with `getRouteApi(...).useSearch()` and change them with `navigate({ search, replace: true })`, and defaults are left out of the URL. Reloading or sharing a link therefore keeps the view.

## Commands

- `bun run dev` — apply the migrations in `drizzle/` and run Vite + Elysia with watch/HMR (the `serve` targets of `frontend` and `backend`; `bun run dev:web` and `bun run dev:api` start one).
- `bun run build` — build the Vite frontend SPA into `dist/client`, and bundle the API server and migrate script with their dependencies into `dist/server` (used by the Docker image, which ships no `node_modules`).
- `bun run start` — build the frontend and run one Elysia process that serves the static SPA and API.
- `docker compose --env-file .env build app` — build the production image containing the frontend and API.
- `docker compose --env-file .env up -d app` — run the built app image locally with the Compose PostgreSQL, Garage and Keycloak (development only; see below).
- `bun run db:generate` — generate a Drizzle migration from the app and auth schemas, to review and edit by hand (see [Writing a migration](#writing-a-migration)).
- `bun run db:migrate` — apply the migrations in `drizzle/` (the image runs the bundled copy with `bun server/db/migrate.js`).
- `bun run db:check` — check that the migrations build exactly the schema in code, using two scratch databases on the `DATABASE_URL` server.
- `bun run test` — run the unit tests of every Nx project (`bun test` runs them all in one process), including React component tests (`*.test.tsx`) with Testing Library on a happy-dom DOM, preloaded from `src/client/test/` via `bunfig.toml`.
- `bun run test:e2e` — build and start the production app image with an isolated PostgreSQL + Keycloak Compose stack, apply migrations, run the Playwright tests against the image, then tear the stack down. Three projects run:
  - `chromium` (`e2e/*.pw.ts`): browser tests of the UI, mostly happy paths, tagged `@owner`, `@admin` or `@member`.
  - `api` (`e2e/api/*.api.ts`, tagged `@api`): every API route with its successes and error responses (401, 403, 404, 409, 422, …). Each spec creates its own organization through the API; the browser only signs the Keycloak accounts in.
  - `api-coverage` (`e2e/api/coverage.check.ts`): runs after `api` and fails if any route in the server's route table wasn't called with both a successful (2xx) and a refused (4xx) response. A new endpoint needs API tests for both.
  Run one part with e.g. `bun run test:e2e --project=api-coverage` (it pulls in `api`) or `bun run test:e2e --grep=@member`.
- `bun run test:e2e:install` — install Playwright's Chromium browser for E2E tests.
- `bun run lint` / `bun run lint:fix` — check or apply Biome formatting/lint fixes.
- `bun run knip` — find unused dependencies, files, and exports.
- `bun run hooks:install` — install this repository's hk pre-commit hook (requires hk).
- `bun run hooks:validate` — validate `hk.pkl`.
- `hk check --all` — run Biome, type-check, unit tests, and Knip across the repo.
- `bun run typecheck` — type-check the project.

The API follows Elysia's feature-module layout in `src/server/api/`. `index.ts` composes the app. Each `modules/<topic>/` folder (session, organizations, state, team, absences, holidays, calendar, time, projects, integrations, webhooks, expenses, finance, files, audit) has:
- `index.ts`, the controller: routes, with the request schemas from `src/shared/api/`.
- `service.ts`, the business logic.

Tracker clients, sync and worklogs live in `src/server/integrations/`, and the public holiday sources in `src/server/holiday-sources.ts`. `plugins/access.ts` provides the `signedIn` and `org` macros. They resolve the user or org viewer, enforce roles, and reject cross-origin changes.

### API contract

`src/shared/api/<topic>.ts` describes each module's routes for both sides:

- `<Topic>Model` holds the request schemas (body, query, params) as plain TypeBox (`@sinclair/typebox`), built from the primitives in `primitives.ts`. Elysia compiles them ahead of time; use them in the route options. Only Elysia-specific parts, like uploaded files (`t.File()`), are added on the server.
- Input types are derived from the schemas with `Static<...>`, and response types (`ExpenseResponse`, `ChangeResponse`, …) are declared next to them. Handlers are checked against the response types with a return type or `satisfies`, and `src/client/lib/api.ts` uses the same types, so a changed contract fails the typecheck on both sides.
- The client checks a request body against its schema before sending it (`assertInput` in `api.ts`, compiled with TypeBox's `TypeCompiler` in `src/client/lib/validation.ts`), so forms show what the server would reject. The validator and schemas load on the first such request, which keeps TypeBox out of the initial bundle.

Use plain TypeBox types in shared schemas, not Elysia's `t`: it is the same library, but the client can't import Elysia. Two differences matter: `Type.Integer` rejects numeric strings in JSON bodies, and numbers in a query string need `Type.Number` (see `queryCount`), which Elysia converts from text.

Locally, Vite and Elysia run as separate processes for HMR and API service. In the production image, a single Elysia listener serves the built Vite SPA and the API from the same origin. `compose.yaml` is for local development and tests only: it starts Keycloak in dev mode with an `admin`/`admin` console and falls back to the published example credentials for Garage and PostgreSQL. In production, run the app image on port 3000 behind TLS with its own PostgreSQL, S3 storage and identity provider, and set every secret (`BETTER_AUTH_SECRET`, `INTEGRATION_SECRET`, `OIDC_CLIENT_SECRET` and any other sign-in method's secrets, `SMTP_URL`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `DATABASE_URL`) explicitly.

## Operational checks

`GET /health` checks process liveness. `GET /ready` checks PostgreSQL and returns 503 when unavailable; use it for deployment readiness. File storage is optional and does not gate readiness. API responses include `x-request-id`; request logs include that identifier, method, path, status and duration without query strings or bodies.

The server reads its settings once at start-up (`src/server/config.ts`) and refuses to start with every problem listed when one is missing or malformed; production has no development fallbacks for `DATABASE_URL` or `BETTER_AUTH_URL`.

Logs are JSON, one object per line, with `level`, `time` and `msg`; errors carry their name, message, stack and cause. Set `METRICS_PORT` to serve Prometheus metrics (requests by method, route and status, request durations, memory and uptime) at `/metrics` on that port, apart from the public one.

On `SIGTERM` or `SIGINT` the server answers `/ready` with 503, waits `SHUTDOWN_DELAY_MS` for the load balancer to stop routing to it, lets open requests finish (up to 15 seconds) and closes the database pool.

## Kubernetes

Use the [Helm chart](charts/mainty/README.md) to deploy Mainty with a migration
init container. CI pushes the chart to `oci://ghcr.io/philiplehmann/charts/mainty`
after every image push.
