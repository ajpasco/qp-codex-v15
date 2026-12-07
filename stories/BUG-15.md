# BUG-15 — Refresh the confirmed vote in an already-open sibling tab
Severity: medium
Category: prd
Requirements: REQ-3 AC3
Visible: yes
Product: yes
Files: frontend/app/p/**, frontend/e2e/**
Status: backlog
Workaround: Reload the sibling tab to see the recorded choice.

## What

When two tabs in the same browser profile are already open, the second tab can keep its voting control enabled after the first records a vote. Bring the sibling tab to the confirmed ballot while preserving one vote per profile.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Submit a vote while a second tab with the same marker is open | edge | The second tab shows the recorded choice and read-only ballot. |
| View in a different profile | works | The separate profile sees the new count and can still vote once. |

## Notes

The batch reviewer found the personal lookup stops checking after an initial empty choice, while the public tally keeps refreshing.
