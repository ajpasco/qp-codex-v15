# BUG-1 — Time publication from submission
Severity: medium
Category: prd
Requirements: REQ-1 AC4
Visible: yes
Product: yes
Files: frontend/app/_components/create-poll.tsx, frontend/lib/**, frontend/e2e/**
Status: backlog

## What

Measure the ten-second publication deadline from form submission, including time spent retaining creator proof. Keep the form and its pending submission available for an idempotent retry.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Delayed IndexedDB and no service reply | fails properly | The attempt shows “We couldn't confirm publication. Try again.” at ten seconds from submission and preserves the entries. |

## Notes

Independent QA held the service response after delaying IndexedDB by 1.2 seconds and saw the error at 11.6 seconds. See the STR-1 review and QA reports.
