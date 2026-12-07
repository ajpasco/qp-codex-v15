role: batch-review
story: quick-poll
provider: codex
model: gpt-6.2-astra
effort: high
sandbox: read
started: 2026-12-07T01:19:58Z
finished: 2026-12-07T01:26:01Z
exit: 0
tokens: input=2930495 cached=2795392 cache_write=0 output=10111
turns: 1
cost_usd: 2.60
verdict: changes
commits:
tests: passed=1 failed=0 command="pytest --capture=sys -p no:cacheprovider -q backend/tests/test_ops.py::test_backup_accepts_database_urls_without_query_parameters"
screenshots:
---
fix STR-0/1/2/4/5 backend/app/settings.py:80, backend/app/routers/polls.py:31 — Startup accepts https://poll.test:443. Browsers serialize that origin as https://poll.test. An in-process request returned 403, blocking publication, voting, editing and deletion. Normalize the configured origin before comparison.
Severity: high
Category: deploy

fix STR-4 backend/tests/test_edits.py:49 — Restore the locked revisionless edit fixtures.
test-change: 608d209 invalid The original requests can pass while protecting newer edits.
real code: 608d209 Under the poll lock, check proof and voting closure, then validate the ballot. Accept an identical replay. For a changed ballot with omitted revision, allow the write only at revision 1. Return 422 thereafter. Keep explicit revision checks.
Severity: medium
Category: test

fix STR-2/3 frontend/app/p/[pollId]/use-poll-access.ts:47 — An already-open sibling tab stops checking the browser’s choice. After voting elsewhere, its tally updates while Submit vote stays enabled.
Workaround: Reload the sibling tab.
Severity: medium
Category: prd

founder STR-0 checks/common:7 — Bootstraps CI dependencies.
Severity: medium
Category: test

founder STR-0 checks/lint:4 — Gates ESLint and Ruff.
Severity: medium
Category: test

founder STR-0 checks/test:28 — Provisions PostgreSQL and runs browser regression.
Severity: medium
Category: test

founder STR-0 checks/types:7 — Gates TypeScript and mypy.
Severity: medium
Category: test

founder STR-0 release.config:2 — Configures migration backups and release probes.
Severity: medium
Category: deploy

All six stories committed tests first. Full-suite results come from story QA.
