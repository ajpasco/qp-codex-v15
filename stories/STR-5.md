# STR-5: Delete a poll and retire its link
Requirements: REQ-2, REQ-4, REQ-5, REQ-6
Visible: yes
Product: yes
Files: frontend/app/p/**, frontend/app/_components/**, frontend/lib/**, frontend/e2e/**, backend/app/models.py, backend/app/schemas.py, backend/app/routers/polls.py, backend/app/services/polls.py, backend/migrations/versions/**, backend/tests/**, ops/sample-data, docs/deployment.md

## What

The creating browser can [confirm deletion](../docs/mockup.html#delete-confirm) before or after voting. The confirmation explains that the link and results become unavailable to everyone.
Cancel to keep the poll, or confirm and see [“Poll deleted.”](../docs/mockup.html#poll-deleted) when the action succeeds.
The share URL and open viewer pages show [“This poll is unavailable.”](../docs/mockup.html#poll-unavailable).
If the action times out, the creator can [retry](../docs/mockup.html#delete-failed) and still learn whether it completed.

## Out of scope

Public deployment and production acceptance before the founder makes the HTTPS app available.

## Test matrix

| Case | Kind (works / fails properly / edge) | Expected |
| --- | --- | --- |
| Confirm or cancel deletion | works | Only the verified creator sees delete access and the corresponding share hint. Cancel preserves counts and content. Confirmation works before or after voting and shows “Deleting…” while disabling repeat submission. On success, the creator sees “Poll deleted.” and new and open viewers see “This poll is unavailable.” |
| Unauthorized deletion | fails properly | A separate browser, wrong proof or proof for another poll cannot delete through the UI or API. A poll created without proof remains public when storage is enabled later. Poll and counts stay intact. |
| Failed delete and lost acknowledgement | edge | On service error or ten seconds without an answer, show “Couldn't confirm deletion. Try again.” After a committed delete with a lost acknowledgement, deliver a polling 404. The creator retains the retry action and its key. The matching retry returns 204, shows “Poll deleted.” and stops polling. An ordinary viewer sees the unavailable state. |
| Replay publication after deletion | edge | Deletion removes content, options and vote rows in the same transaction that marks the publish receipt deleted and stores a minimal deletion receipt. Replaying the deleted publish key with identical or changed input returns 410 and leaves the link unavailable. The creation page ends that submission and shows the unavailable state. |
| Delete with keyboard | works | At 390 and 1280 px, keyboard users can reach confirmation, cancel, delete and retry with visible focus and 44 by 44 CSS px targets. |
| Restore after post-backup changes | edge | In disposable services, take a dump, then commit a create, edit, vote and delete. Drain writes, restore and reconcile. Compare committed rows, proofs, counts, revisions and receipts, and verify live links and deleted 404s before cutover. |
| Release acceptance rehearsal | works | The isolated full-stack build exercises JRN-1 through JRN-3, including a five-second cross-browser update, duplicate-vote prevention, a failed submission with retained input and a deleted link. The runbook gives the same checks for the founder’s eventual public HTTPS deployment in the supported browsers. |

## Notes

- Depends on STR-4. Completes management in REQ-5 AC1 and AC4, creator access copy in REQ-2 AC1, deleted links in REQ-4 AC3 and deletion privacy in REQ-6 AC3. Rehearses the REQ-6 AC4 verification locally. Public acceptance follows founder deployment as described in STR-0.
- Verify creator proof under the poll lock. Generate a private deletion key on confirmation and reuse it until the action resolves. Retain only opaque identifiers and key digests needed to recognize the retries. Keep creator action state through background 404s while the deletion is unresolved.
- Extend local sample data for the delete walkthrough and run the complete regression command from STR-0. Record the recovery rehearsal steps in the deployment runbook.
