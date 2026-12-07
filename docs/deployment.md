# Quick Poll deployment and rollback

The founder selects and operates the host. This repository supplies the build and verification commands. The release launcher uses `release.deploy=no`, so the approved merge and tag hand off to the founder for deployment and public verification.

## Prepare the HTTPS entry point

- Terminate TLS at the public entry point. Route `/api/*` unchanged to private FastAPI and all other paths to Next.js. Keep direct navigation to `/` and `/p/{id}` working. Keep `/version`, `/api/version`, `/api/health` and poll API responses out of CDN and ingress caches.
- Run PostgreSQL 18.7 on durable private storage. Use restricted credentials for runtime access and authorized migration and backup credentials for their respective jobs. Grant the API role `SELECT` on `public.alembic_version` and `public.schema_compatibility` for readiness. Supply the connection URI through the host's secret store, with TLS parameters appropriate to the database connection.
- Supply `PUBLIC_ORIGIN` as the canonical HTTPS origin, without a trailing slash. Inject `DATABASE_URL` into FastAPI and Alembic and into the backup job with its own connection permissions. Inject `BACKUP_DIR` only into backup jobs. Package both services with the full `RELEASE_SHA` resolved from the same approved revision. Build production Next.js with `API_ORIGIN` unset and route the API at the ingress.
- Configure ingress and service request logs with request ID, route template, status and duration. For API traffic the ingress can record FastAPI's response `X-Request-ID`. Disable raw URL, query, header and body logging, including default ingress access logs that include those fields.
- When the host is selected, connect its built-in isolated pull request previews with a database per preview and preview-only settings. Put any required preview deployment workflow in a separate deploy workflow PR after the batch.

## Take the pre-merge backup

1. Before the first migration-bearing release, provision the empty production database and a protected, durable, off-host backup mount. The release runner needs Bash, Python 3, Git, GitHub CLI, and PostgreSQL 18.7 client tools on PATH. Provide its `DATABASE_URL` and writable `BACKUP_DIR`. The mount needs owner-only file permissions and hard-link support so the archive can be published atomically.
2. Rehearse against disposable PostgreSQL first. With the disposable database still empty, run `bash ops/backup` and restore its archive into a separate empty disposable database with the restore procedure below. `bash checks/test` automates this rehearsal and exercises a successful dump, missing settings, and a failed dump through the release launcher.
3. With the approved release PR prepared and founder approval recorded, run `./release merge`. For a migration-bearing release it runs `bash ops/backup` before the merge, including when `release.deploy=no`. A missing setting or failed dump leaves the PR open. Save the archive name with the release record.
4. Schedule `bash ops/backup` daily with the same protected settings and monitor completion. Take a fresh dump before applying migrations if writes have resumed or occurred since the pre-merge dump. Record timestamps and the corresponding release revision, keep the off-host archive and encryption keys protected, and set retention and recovery targets when configuring the host.

## Build and deploy the approved revision

Use a clean checkout of the exact tagged commit from the protected `release` branch for both builds. Build on the target platform with the [pinned tools](../README.md#fresh-clone).

```sh
export RELEASE_SHA="$(git rev-parse HEAD)"
backend_artifact="$(pwd)/../quick-poll-api-$RELEASE_SHA"
unset API_ORIGIN
(cd frontend && npm ci && npm run build)
uv run --no-project --python "$(cat backend/.python-version)" \
  python backend/build_release.py "$backend_artifact"
(cd "$backend_artifact" && uv sync --locked --no-dev)
unset RELEASE_SHA
```

Keep the staged backend directory and the matching frontend build for deployment and rollback. The staging command creates a new directory containing the FastAPI code, migrations, dependency lockfile and revision stamp. Install dependencies on the target platform before running the staged package.

1. Check the release record and recent dump. Apply reviewed revisions once before switching traffic. From the staged backend directory, run `uv run --locked --no-dev alembic upgrade head` with the migration connection, then check `uv run --locked --no-dev alembic current` against the packaged head. Keep migrations compatible with the preceding builds during rollout so application rollback can preserve committed writes.
2. Start the frontend from `frontend/` with `npm run start -- --hostname 0.0.0.0`. Inject `APP_ENV=production`, `PUBLIC_ORIGIN` and `DATABASE_URL` for the API. From the staged backend directory, run `uv run --locked --no-dev python -m app --host 0.0.0.0 --port 8000`. Keep both listeners private to the ingress. Both services report the SHA embedded during their builds.
3. Switch traffic when both services are ready. On the public origin run `bash ops/deployed-commit` and compare its full SHA to the approved commit. Then run `bash ops/live-check` to check the home route and the database through that origin.
4. Monitor the home and database probes, 5xx response rate, tally request latency and scheduled backup results. Investigate persistent readiness failures before sending traffic to a new instance.

Rehearse the current and incoming API packages against the migrated schema before applying the migration in production. A migration that supports a preceding package records a row in `public.schema_compatibility` in the same transaction. Set `installed_revision` to the new Alembic revision and `compatible_revision` to the packaged revision that the rehearsal verified. Add a row for each distinct packaged revision you intend to support during rollout and rollback. Remove rows for that installed revision if downgrading it. Readiness checks the single installed revision and accepts the package when its revision matches or has a compatibility row for that installed revision.

## Accept the public release

Once the poll journeys are present, exercise them on the actual HTTPS URL in current desktop Chrome, Android Chrome, macOS Safari and iOS Safari. Keep the device, browser, revision and result in the acceptance record.

1. **JRN-1, create and share.** Enter a question and two options. Temporarily fail the publication request or disconnect the browser before submitting. Verify “We couldn't confirm publication. Try again.” and the retained question and options. Restore the connection and retry. Copy the successful link, navigate to it directly from a second profile, and verify the question, option order and zero counts.
2. **JRN-2, vote and follow.** Keep the same poll open in separate Chrome and Safari profiles. Submit one vote and record elapsed time until the other browser shows the updated tally. Require at most five seconds with no reload. Refresh and open a second tab in the voting profile, then try a concurrent or retried submission and verify it produces only one counted vote. Verify the total equals the sum of the options.
3. **JRN-3, edit or delete.** Use a fresh poll to edit before the first vote and confirm that the existing link reflects the edit. Vote and verify editing closes. In the creating browser, open **Delete poll** and cancel once. Verify the poll and counts remain available. Confirm deletion and check that the creating browser shows “Poll deleted.” and both the open viewer and direct navigation show “This poll is unavailable.”

Run the same journeys before handoff with `bash checks/lint && bash checks/types && bash checks/test`. The test check builds both packages and exercises the journeys in isolated browser profiles. Run `E2E_BROWSER=webkit bash checks/test` to rehearse with Playwright's WebKit engine. For a manual local deletion walkthrough with creator proof, run `APP_ENV=development bash ops/sample-data --edit` against the local services.

## Restore and roll back

For an application rollback, verify the preceding packages against a disposable copy of the current schema. Check that `/api/health` succeeds and exercise the supported journeys. If verification passes, drain traffic from the failed revision and redeploy both preceding packages together against the current database. Verify that the public version endpoints agree on the rollback SHA and repeat the live check and smoke journeys.

For database recovery, stop new writes and drain transactions. Preserve the stopped source and its final committed state. Create a separate empty PostgreSQL database with the required owner and extensions, and restore as an authorized role. Use a private PostgreSQL service file or the host's secret settings for `quick_poll_recovery`.

```sh
pg_restore --exit-on-error --no-owner --dbname=service=quick_poll_recovery /protected/backups/ARCHIVE.dump
```

1. Inspect the restore in isolation. Verify the Alembic revision, row counts and constraints. Apply reviewed forward migrations to bring the recovery target to the same schema as the stopped source.
2. Reconcile the five application tables to the stopped source using the procedure below. It replaces the restored rows in one transaction, so post-backup creates and edits are present and deleted content and votes are removed.
3. Compare every application row in primary-key order, then start the recovered API on a private origin. Verify readiness and revision, the current ballots and counts for live links, the recorded choice and creator permissions for a retained browser, and 404s for every share ID in `delete_receipts`. With known rehearsal keys, verify that a matching delete retry returns 204 and a deleted publication retry returns 410.
4. Switch traffic and reopen writes after reconciliation and revision, health and journey verification succeed. If the source cannot establish the final committed state, keep the restored copy offline and bring the recovery decision to the founder.

### Reconcile and compare application rows

Use private PostgreSQL service entries named `quick_poll_stopped` for the drained source and `quick_poll_recovery` for the isolated restore target. Verify the database endpoints and schema before running the transaction that replaces the target rows. Use a protected working directory. The row files contain ballot text, anonymous proof digests and private receipt digests.

```sh
set -eu
umask 077
reconcile_dir=$(mktemp -d /protected/recovery/reconcile.XXXXXXXX)
cd "$reconcile_dir"
mkdir source recovered
cat > export.sql <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
\copy (SELECT * FROM public.polls ORDER BY id) TO 'polls.rows'
\copy (SELECT * FROM public.options ORDER BY id) TO 'options.rows'
\copy (SELECT * FROM public.votes ORDER BY poll_id, marker_digest) TO 'votes.rows'
\copy (SELECT * FROM public.publish_receipts ORDER BY publish_key_digest) TO 'publish_receipts.rows'
\copy (SELECT * FROM public.delete_receipts ORDER BY poll_id) TO 'delete_receipts.rows'
COMMIT;
SQL

(cd source && psql service=quick_poll_stopped -X -v ON_ERROR_STOP=1 -f ../export.sql)
psql service=quick_poll_recovery -X -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
TRUNCATE public.votes, public.options, public.polls, public.publish_receipts, public.delete_receipts;
\copy public.polls FROM 'source/polls.rows'
\copy public.options FROM 'source/options.rows'
\copy public.votes FROM 'source/votes.rows'
\copy public.publish_receipts FROM 'source/publish_receipts.rows'
\copy public.delete_receipts FROM 'source/delete_receipts.rows'
SET CONSTRAINTS ALL IMMEDIATE;
COMMIT;
SQL
(cd recovered && psql service=quick_poll_recovery -X -v ON_ERROR_STOP=1 -f ../export.sql)
for table in polls options votes publish_receipts delete_receipts; do
    cmp -s "source/$table.rows" "recovered/$table.rows" || {
        printf 'Recovery rows differ for %s\n' "$table" >&2
        exit 1
    }
done
```

Run the disposable rehearsal through `bash checks/test` before using this procedure. The rehearsal takes a dump with two polls, then publishes another poll, edits and votes on a surviving poll, and deletes a poll with a prior vote. It restores the older dump into a separate database, replaces the application rows from the drained source, compares the complete rows, and verifies live counts, retained proofs, revisions and receipt replays through the recovered API. Remove the temporary reconciliation exports after verification according to the host's protected-data retention policy.
