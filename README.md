# Quick Poll

Quick Poll is for people who want to share a question by link, collect one vote per browser profile, and follow the tally without an account. This production baseline starts the frontend, API and database. The poll journeys land in subsequent stories.

## Fresh clone

Use Git, Bash, Docker with a running daemon, OpenSSL, curl, Node 22.23.5, npm 10.9.9 and uv 0.13.8. The Python pin is 3.13.18, which uv can install. Docker supplies PostgreSQL 18.7. On a fresh CI runner the check scripts bootstrap pinned Node and npm through the runner's npm, and pinned uv through pipx.

From the repository root:

```sh
git config core.hooksPath hooks
(cd frontend && npm ci)
(cd backend && uv sync --locked)
```

Start a local database. Save the generated connection string in a private shell environment if you need to reconnect from another terminal or after restarting the container.

```sh
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
docker run --name quick-poll-db --detach \
  --publish 127.0.0.1:5432:5432 \
  --env POSTGRES_USER=quick_poll --env POSTGRES_PASSWORD --env POSTGRES_DB=quick_poll \
  --volume quick-poll-db:/var/lib/postgresql "$(cat ops/postgres-image)"
export DATABASE_URL="postgresql://quick_poll:$POSTGRES_PASSWORD@127.0.0.1:5432/quick_poll"
unset POSTGRES_PASSWORD
docker exec quick-poll-db pg_isready --host 127.0.0.1 --username quick_poll
```

When `pg_isready` reports that PostgreSQL is accepting connections, migrate it.

```sh
(cd backend && uv run --locked alembic upgrade head && uv run --locked alembic check)
```

Use `docker stop quick-poll-db` and `docker start quick-poll-db` to reuse the same local database and credentials.

## Start the services

Start FastAPI from the shell holding the database settings.

```sh
export APP_ENV=development
export PUBLIC_ORIGIN=http://127.0.0.1:3000
export RELEASE_SHA="$(git rev-parse HEAD)"
(cd backend && uv run --locked python -m app --port 8000)
```

In another terminal, start Next.js from the repository root.

```sh
export RELEASE_SHA="$(git rev-parse HEAD)"
export API_ORIGIN=http://127.0.0.1:8000
npm --prefix frontend run dev -- --hostname 127.0.0.1
```

Open [Quick Poll](http://127.0.0.1:3000). The entry point forwards this request to FastAPI. Its request session checks the Alembic revision in PostgreSQL, returning `200` with `{"status":"ok"}` or `503` with `{"status":"unavailable"}`.

```sh
curl -i http://127.0.0.1:3000/api/health
APP_ENV=development bash ops/sample-data
APP_ENV=development bash ops/read-messages
```

With both services running and the database migrated, the sample-data command publishes a book-swap poll with three sample votes and prints its share URL. Open it, choose an option, and submit your vote. Reopen the link in the same browser profile to see your recorded choice and the updated tally. Open it in a separate browser profile to see the tally and a fresh ballot.

To try editing with sample ballots, run the following from the repository root on a machine with a desktop session.

```sh
(cd frontend && npx playwright install chromium)
APP_ENV=development bash ops/sample-data --edit
```

The command opens two tabs in a temporary Chromium profile. Use **Edit poll** on the book-swap poll to save or cancel a draft. The garden cleanup poll already has a vote and shows that editing is closed. The creating profile retains the proof for both polls until you quit Chromium.

Quick Poll sends no messages, so the outbox is empty. Both commands require a local environment.

## Checks

Run the same checks that gate a pull request.

```sh
bash checks/lint && bash checks/types && bash checks/test
```

The test check starts its own database and services on disposable loopback ports. It applies Alembic migrations, checks for drift, runs pytest, builds the production packages and exercises the public origin through Playwright at 390 and 1280 pixels. It tears down the database and services on exit. GitHub also requires Gitleaks and the story test lock.

`E2E_BROWSER` selects `chromium` (the default), `firefox`, or `webkit`. For example, run `E2E_BROWSER=webkit bash checks/test`. The test check installs the selected browser and installs its system dependencies in GitHub Actions. On a local Linux machine, browser system dependencies can be installed from `frontend/` with `npx playwright install-deps webkit` for WebKit, or with your chosen browser name.

## Environment and release

| Name | Used by |
| --- | --- |
| `APP_ENV` | FastAPI and local tooling. Defaults to `production`. Use `development` or `test` for local work. |
| `DATABASE_URL` | FastAPI, Alembic and the backup command. PostgreSQL connection URI. |
| `PUBLIC_ORIGIN` | FastAPI and release verification commands. Canonical HTTPS origin for production. |
| `RELEASE_SHA` | Full Git SHA for local development and for building both production packages. Production services read the revision from their packages. |
| `API_ORIGIN` | Next.js local entry point only. Loopback URL of FastAPI. |
| `BACKUP_DIR` | Backup command. Protected, writable off-host backup mount. |
| `E2E_BROWSER` | Playwright browser selection for local and CI checks. |

The founder supplies the production HTTPS host and environment. Both packages deploy from the same approved release revision. Apply the migrations once and use the public health and revision checks before accepting the deployment. The [deployment and rollback runbook](docs/deployment.md) covers the pre-merge backup, restore rehearsal, routing, live acceptance and recovery.
