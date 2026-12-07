# BUG-12 — Show unavailable in a second creator tab after deletion
Severity: medium
Category: prd
Requirements: REQ-6 AC2, REQ-6 AC3
Visible: yes
Product: yes
Files: frontend/app/p/**, frontend/lib/polls.ts, frontend/e2e/**
Status: backlog
Workaround: Reload the tab that is stuck on Try again.

## What

When two tabs in the creator's browser submit deletion and the second request returns 404, show “This poll is unavailable” in the second tab. Preserve same-request retries when the response was lost.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Two creator tabs submit deletion | edge | The successful tab confirms deletion and the second tab shows the unavailable state. |
| Deletion commits but the first response is lost | fails properly | The creator can retry the same request and receive a deletion confirmation. |

## Notes

STR-5 review and QA reproduced the loop at 390 and 1280 pixels. Retrying from the second tab resends its rejected deletion key.
