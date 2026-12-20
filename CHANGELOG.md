# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Public holidays by region: administrators add regions (e.g. Aarau or
  Katowice) under *People → Public holidays*, import each year's holidays from
  the built-in date-holidays data or the OpenHolidays API, tick the days that
  apply, add their own, and assign members. A member's public holidays are
  days off in the plan, contract targets and holiday balances.
  `OPENHOLIDAYS_URL` points to another OpenHolidays instance or `off`.
- *Work hours*: charts of hours per day, the overtime balance and hours per
  project or person, and working-time records as PDF, Excel, CSV, iCalendar
  and HR-XML `TimeCard` (`GET /api/orgs/:org/time/report`). Days list start,
  end, breaks, time worked and overtime as Art. 73 ArGV 1 and § 16 ArbZG ask,
  and are checked against Swiss or German limits on breaks, rest and hours.
- `METRICS_PORT` serves Prometheus metrics at `/metrics` on a separate port;
  the Helm chart's `metrics.enabled` turns it on.
- Graceful shutdown: on `SIGTERM` the server reports not-ready, waits
  `SHUTDOWN_DELAY_MS`, drains open requests and closes the database pool. The
  Helm chart sets `terminationGracePeriodSeconds` (default 30).
- `DATABASE_POOL_MAX`, `DATABASE_IDLE_TIMEOUT_SECONDS` and
  `DATABASE_STATEMENT_TIMEOUT_MS` tune the database pool; statements now time
  out after 30 seconds by default.
- Images are signed with cosign and published with SBOM and provenance
  attestations. CI reports fixable vulnerabilities in each image and in
  `bun.lock` (the image bundles the JavaScript dependencies, so its scan can't
  see them) without blocking the release; a weekly scan of both fails on
  fixable critical ones.
- The Docker image has a `HEALTHCHECK`.
- CI publishes the Helm chart to `oci://ghcr.io/philiplehmann/charts/mainty`
  after every image push.

### Changed

- The server reads and validates its settings once at start-up and refuses to
  start with every problem listed. In production, `DATABASE_URL` and
  `BETTER_AUTH_URL` no longer fall back to development values.
- Server logs are JSON lines with `level`, `time` and `msg`.
- Pages load their code on demand instead of in one bundle.
- Unexpected errors show an error page instead of the router's default.
- Builds, dev servers and unit tests run through Nx, with `frontend`, `backend`
  and `shared` projects. `bun run build` now builds both the SPA and the server
  bundle; `bun run build:server` is gone.

## [0.1.0] - 2026-12-12

First release.

[Unreleased]: https://github.com/philiplehmann/mainty/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/philiplehmann/mainty/releases/tag/v0.1.0
