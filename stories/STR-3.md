# STR-3: Follow the live tally
Requirements: REQ-4, REQ-6
Visible: yes
Product: yes
Files: frontend/app/p/**, frontend/lib/**, frontend/e2e/**, backend/tests/**, ops/sample-data

## What

Open the [public tally](../docs/mockup.html#ballot) in two browsers. When one votes, both tallies update within five seconds without a reload.
Watch the counts from the ballot, the [read-only voted view](../docs/mockup.html#vote-confirmed), or a browser with voting storage blocked.
After ten seconds without a successful snapshot, see [“Counts may be out of date.”](../docs/mockup.html#poll-stale) alongside the last counts.
The next current snapshot clears the warning and keeps an unsubmitted choice that is still available.

## Out of scope

Creator controls. The edit and delete stories exercise how this refresh handles their committed changes.

## Test matrix

| Case | Kind (works / fails properly / edge) | Expected |
| --- | --- | --- |
| Cross-browser live count | works | In two visible, independent profiles, a confirmed vote appears in both within five seconds of confirmation without reload. Each total equals the sum of its counts. Check the same update while watching without voting and with voting storage blocked. |
| Tally deadline under expected launch load | works | With 50 open poll pages refreshing every two seconds on a working connection, sample confirmed votes meet the five-second deadline. Tally traffic and responses use the public snapshot contract. |
| Lost refresh or service errors | fails properly | Ten seconds after the last successful snapshot, including the initial load, show “Counts may be out of date.” beside the last counts. Keep an available selection. The first current success clears the notice, including an equal revision with unchanged counts. |
| Slow and overlapping snapshots | edge | Start requests every two seconds with 2.5-second responses and keep displaying progress. Deliver revision 8 from the earlier request and revision 7 from the later one. The ballot and counts stay at revision 8, and the lower revision cannot clear staleness. |
| View changes and terminal response | edge | Returning to a tab fetches immediately. After navigation, explicit retry or a confirmed vote, ignore reads from the previous view or attempt. A current 404 takes the public viewer to “This poll is unavailable.” and an outstanding success cannot restore the old tally. |

## Notes

- Depends on STR-2. Covers REQ-4 AC2 and AC4, and the live update portion of the REQ-6 AC4 acceptance walkthrough.
- Use the [live refresh contract](../docs/spec.md#code-structure). Fetch on enter, every two seconds while visible, on return to a tab and after confirmed mutations. Keep eligible overlapping reads. Apply higher revisions and use equal revisions to confirm freshness. Discard lower revisions. Clean up timers on unmount.
- Extend the local sample walkthrough with two browser profiles using the same link and a way to observe a vote and stale recovery in the isolated test setup.
