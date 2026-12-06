# STR-2: Cast one vote per browser
Requirements: REQ-2, REQ-3, REQ-4, REQ-6
Visible: yes
Product: yes
Files: frontend/app/p/**, frontend/app/_components/**, frontend/lib/**, frontend/e2e/**, backend/app/schemas.py, backend/app/routers/polls.py, backend/app/services/polls.py, backend/tests/**, ops/sample-data

## What

Open a [shared ballot](../docs/mockup.html#ballot), select one option by keyboard or pointer, and submit it without signing in.
The page shows progress and then [the recorded choice and updated tally](../docs/mockup.html#vote-confirmed).
Refresh, reopen or open a second tab in the same browser to see the same confirmed choice.
Keep a choice when [submission fails](../docs/mockup.html#vote-failed) and retry. A browser with [site data blocked](../docs/mockup.html#vote-storage) can still view the tally.
The share confirmation explains that anyone with the URL can view the tally and vote.

## Out of scope

Continuous tally updates, editing or deleting, and the changed-option flow caused by editing.

## Test matrix

| Case | Kind (works / fails properly / edge) | Expected |
| --- | --- | --- |
| First choice by keyboard or pointer | works | The native single-choice group is labeled “Choose one option.” with visible focus and 44 by 44 CSS px targets at both widths. While pending, “Submitting vote…” prevents repeat submission. On commit, “Your vote is counted” identifies the choice, replaces the controls with a read-only ballot and refreshes the tally. |
| No selected option or invalid API option | fails properly | The form shows “Choose an option to vote.” for an empty submit. The API records no vote for a missing marker or an option from a different poll. |
| Reload, reopen or separate profile | works | The same profile sees its own confirmed choice across tabs and reloads. A distinct profile can vote once and sees only its own choice. The public snapshot exposes aggregate counts and no individual vote records or markers. |
| Two concurrent first tabs | edge | Concurrent marker initialization reads back one committed marker for the poll. Simultaneous submissions over separate API sessions, including different selected options, record one vote. Replay returns the recorded choice and leaves the count and revision unchanged. |
| Failed or unanswered vote and retry | fails properly | On service error or at ten seconds, show “We couldn't confirm your vote. Try again.” and retain the available selection. Retrying after a committed vote whose acknowledgement was lost shows the recorded choice with no additional vote. |
| Marker storage denied | fails properly | Show “Allow this browser to save site data to vote.” when the marker cannot be saved and read back. The tally stays available and vote submission stays disabled. |
| Initial personal lookup fails | edge | Keep the tally visible and voting disabled. Retry the existing lookup after failure or its ten-second deadline on the next two-second tick with one lookup active. For a voted marker restore its recorded choice. For an unvoted marker enable the ballot. Ignore late or superseded results. |

## Notes

- Depends on STR-1. Covers REQ-3 AC1–AC5 except the retired-option behavior in STR-4. It also completes the public-voting explanation in REQ-2 AC1, the post-vote snapshot in REQ-4 AC1 and the ballot access and privacy criteria in REQ-6.
- Follow the [browser marker and vote contracts](../docs/spec.md#code-structure). Serialize first visits in a single IndexedDB read/write transaction and do a post-commit readback. Resolve the personal lookup before enabling voting. Enforce PostgreSQL uniqueness by poll and marker digest. Under the poll lock, look for a prior vote before validating a new choice, then write the vote and increment the revision together. Use the established two-second timing for personal lookup recovery. STR-3 uses the same cadence for public snapshots.
- Extend local sample data to demonstrate a poll with votes and open it in profiles with and without a recorded choice.
