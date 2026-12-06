# STR-0: Establish the production baseline
Requirements: REQ-6
Visible: no
Product: no
Files: README.md, .gitignore, checks/*, frontend/**, backend/**, ops/**, release.config, docs/deployment.md

## What

A maintainer can start the Next.js frontend, FastAPI service and PostgreSQL database from a fresh clone.
The public entry point routes a request to FastAPI’s database-aware `/api/health` and serves the home route from Next.js.
A pull request runs the checks against its own migrated database and isolated full-stack instance.
The founder has a release and rollback runbook for the eventual HTTPS host.

## Out of scope

Poll journeys, host selection, provisioning a public environment and running a production deployment.

## Test matrix

| Case | Kind (works / fails properly / edge) | Expected |
| --- | --- | --- |
| Fresh-clone setup and production build | works | Pinned tools and locked dependencies install. Alembic migrates disposable PostgreSQL and reports no drift. The production frontend serves `/` directly, and the worked request reaches `/api/health` through the same origin. |
| PR gate and browser setting | works | The existing PR workflow runs `checks/test`, `checks/lint`, `checks/types` and Gitleaks. Playwright runs against isolated services with one `E2E_BROWSER` setting, defaults to Chromium and exercises 390 and 1280 px. |
| Release verification commands | works | The backup restores into a separate disposable database. The deployed revision command prints the full SHA when both uncached version endpoints agree. The live check requires both the home page and database readiness through the entry point. |
| Missing production settings or failed database readiness | fails properly | Required settings are named without exposing values. An unavailable, slow or unmigrated database yields a bounded 503 from `/api/health`. Logs contain request ID, route template, status and duration and exclude secrets and raw request data. |
| Backup error, differing revisions or unhealthy origin | fails properly | The backup exits unsuccessfully and leaves no completed archive. A revision mismatch fails without printing a SHA. An unhealthy app fails the live check. |
| Local tooling invoked in production | fails properly | The sample-data command and local message reader refuse production. The local reader reports an empty outbox because Quick Poll sends no messages. |
| First migration-bearing release with an empty database | edge | Rehearse the pre-merge dump and restore against an empty disposable PostgreSQL instance. Missing settings or a failed dump keep the release PR open even with `release.deploy=no`. A successful dump publishes a restricted, uniquely named archive. |

## Notes

- Follow the [full-stack baseline and production practices](../docs/spec.md#baseline-for-story-0) and the [Next.js](../rules/nextjs.md), [FastAPI](../rules/fastapi.md) and [PostgreSQL](../rules/postgresql.md) rules. Use the health request through the public entry point as the worked example for route registration, settings, the request session and database readiness.
- Keep secrets in the environment. Pin supported Node, Python and PostgreSQL versions, install the existing Git hooks, and set up the four required PR checks using the existing workflow. `checks/test` provisions isolated PostgreSQL, runs `alembic upgrade head` and `alembic check` from `backend/`, runs pytest, builds Next.js and runs Playwright against the two services. Keep the stack rules’ ESLint, Ruff, TypeScript and mypy settings in the lint and type checks.
- Full local and batch regression command is `bash checks/lint && bash checks/types && bash checks/test`. Install the local-only sample-data entry point now and extend it as each journey lands. The PRD has no accounts or groups. Later stories verify isolation between anonymous browser proofs and between polls.
- In `README.md`, explain who Quick Poll serves, prerequisites, environment variable names, fresh-clone setup, local database, sample data, start commands, test, lint and type checks, and `E2E_BROWSER`. Summarize hosting, environment, release and rollback, and link the runbook for the steps.
- Supply the three commands in `release.config`. Document release-only deployment of both packages from the same approved revision, HTTPS routing, settings injection, migrations, daily and pre-migration backups, restore, reconciliation, rollback and health monitoring. Keep `release.deploy=no` per the chosen build-only handoff. The founder supplies `PUBLIC_ORIGIN`, `DATABASE_URL` and `BACKUP_DIR`. Packaging supplies `RELEASE_SHA`. Before the first migration-bearing release merge, the runbook requires the empty production database and protected off-host backup destination, with `DATABASE_URL` and a writable `BACKUP_DIR` available to the release runner. The founder migrates and deploys after the approved merge.
- Connect the host's built-in isolated PR previews after the founder chooses a host. Any needed preview workflow belongs in a deploy workflow PR after the batch. The runbook places public HTTPS acceptance after deployment and walks through JRN-1 through JRN-3 in current desktop and Android Chrome and macOS and iOS Safari, including a five-second cross-browser tally update, duplicate vote prevention, failed submission with retained input and an unavailable deleted link. Later stories add the poll-specific regression cases, including recovery with committed changes after a dump.
