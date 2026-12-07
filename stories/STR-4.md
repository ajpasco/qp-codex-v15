# STR-4: Edit a poll before its first vote
Requirements: REQ-2, REQ-3, REQ-4, REQ-5, REQ-6
Visible: yes
Product: yes
Files: frontend/app/p/**, frontend/app/_components/**, frontend/lib/**, frontend/e2e/**, backend/app/schemas.py, backend/app/routers/polls.py, backend/app/services/polls.py, backend/tests/**, ops/sample-data

## What

In the creating browser, open the poll and use [Edit poll](../docs/mockup.html#manage-poll) before the first vote.
The [edit form](../docs/mockup.html#edit-poll) starts with the published text and options. Save valid changes at the same URL or cancel and return to the poll.
Open viewers see the revised ballot. A viewer whose choice was retired can [choose again](../docs/mockup.html#vote-option-changed).
If the first vote lands while the editor is open, keep the draft in view and explain that [editing is closed](../docs/mockup.html#edit-race).
When saving fails or times out, keep the draft available to retry.

## Out of scope

Deletion and recovery of lost creator proof.

## Test matrix

| Case | Kind (works / fails properly / edge) | Expected |
| --- | --- | --- |
| Save or cancel an edit | works | Verified creator can open the prefilled form. Saving shows “Saving…” and prevents repeats, then publishes the new ballot at the same URL. Cancel leaves the prior ballot intact. Viewers see the saved changes on refresh without reloading. |
| Invalid draft or failed save | fails properly | Shared REQ-1 rules apply in the form and API. Field errors retain all entries. On service error or at ten seconds without an answer, show “Couldn't confirm the changes. Try again.” and retain the draft. |
| Missing or mismatched proof | fails properly | A separate browser, proof for another poll, or a browser that cleared its proof cannot access the editor or save through the API. A poll created without proof stays public after storage is enabled. The creator’s own verified edit access can resolve independently of their voting eligibility. |
| First vote wins the race | edge | With independent database sessions, the first vote commits and a subsequent save under the lock is rejected. The creator sees “Editing is closed because voting has started.” and keeps the open draft. A fresh page shows the closed state. |
| Edit wins the race | edge | Unchanged or reordered options retain their IDs and available selections. Renamed or removed IDs are retired. A racing new vote for a retired ID records nothing, refreshes the choices and shows “That option changed. Choose again.” A concurrent vote for an unchanged option can succeed. |
| Creator layout and private controls | works | Use the editor, save, cancel and read failures by keyboard with visible focus and 44 by 44 CSS px targets at 390 and 1280 px. Only the verified creator sees the edit controls or the share confirmation hint for edit access. |

## Notes

- Depends on STR-3. Covers edit authorization and editing in REQ-5 AC1–AC3, the changed-option behavior in REQ-3 AC1 and the associated REQ-2, REQ-4 and REQ-6 criteria.
- Reuse the create-form fields and validation. Resolve proof in the private lookup independently of the vote marker. In the service transaction, lock the poll, verify proof, and check for recorded votes before changing text or option IDs and bumping the revision.
- Extend local sample data with an editable poll and a poll with voting already started. Keep proof local to the creating browser.

- Batch review of the merged story ruled test change `608d209` invalid. See `.pod/reports/quick-poll-batch-review-20261207T011957Z.md`, including its `real code:` line. Put both affected locked files back exactly as before that commit using `Test-change: STR-4 put back 608d209` and `Restores: 608d209`. Under the poll lock, preserve the original revisionless fixtures while rejecting revisionless changed ballots after a prior edit. Keep stale requests with an explicit revision from overwriting newer changes. Keep the revision hint and creator-storage safeguards. Reintroduce the unaffected coverage from the reverted commit as additions alongside tests for the revision guard and exact replay. Recheck against the published requirements without changing the PRD or architecture.
