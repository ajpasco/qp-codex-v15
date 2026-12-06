# STR-1: Publish a poll and share its link
Requirements: REQ-1, REQ-2, REQ-4, REQ-5, REQ-6
Visible: yes
Product: yes
Files: frontend/app/page.tsx, frontend/app/globals.css, frontend/app/_components/**, frontend/app/p/**, frontend/lib/**, frontend/e2e/**, backend/app/models.py, backend/app/schemas.py, backend/app/routers/polls.py, backend/app/services/polls.py, backend/migrations/versions/**, backend/tests/**, ops/sample-data

## What

Open the [creation form](../docs/mockup.html#create-poll), enter a question and two to five options, and publish without signing in.
Correct errors beside their fields and retry a [failed publication](../docs/mockup.html#create-failed) with the entries preserved.
From the [confirmation](../docs/mockup.html#share-poll), copy or select the URL and open the published poll.
In a second browser the same link shows the public question, options and [zero-count tally](../docs/mockup.html#zero-votes).
When storage is unavailable, the [form warns before publication](../docs/mockup.html#create-storage), and [confirmation](../docs/mockup.html#share-storage) leads to the public view without management access.

## Out of scope

Casting a vote, periodic tally refresh, editing and deleting. Add each confirmation hint for those actions when the action lands.

## Test matrix

| Case | Kind (works / fails properly / edge) | Expected |
| --- | --- | --- |
| Publish and follow the link | works | Starting with two options, publish valid plain text. Confirmation offers a visible selectable URL, “Copy link” and an open link. Copy success says “Link copied”. Opening directly in another profile shows the same choice order and zero counts with “0 votes”. |
| Option and text limits | edge | Add up to five fields and remove down to two with the appropriate controls unavailable at each limit. Labels number each option and the form describes one-line text and length limits. Exactly 200 question characters and 80 option characters are accepted. |
| Invalid input in the form and API | fails properly | Blank or whitespace-only entries, line breaks, overlong text, duplicate options after trim and case comparison, and out-of-range option counts are rejected. The form shows REQ-1 AC2–AC3 copy at the affected fields and retains every entry. A rejected publication creates no poll. |
| Service error or unanswered publish | fails properly | “Publishing…” disables repeat submission. On service error or at ten seconds without an answer, show “We couldn't confirm publication. Try again.” and retain the entries. |
| Concurrent replay and lost acknowledgement | edge | The same frozen submission returns its original share URL and creates one poll. Different input using a claimed live key returns 409. Poll, options and publish receipt commit together. |
| Clipboard unavailable | fails properly | “Couldn't copy the link. Select it to copy it manually.” appears and the URL stays selectable. |
| Browser cannot retain creation proof | edge | Show “Allow this browser to save site data before publishing if you want to edit or delete this poll.” before sending. Publication still works, confirmation says “This poll was published without edit or delete access.” and opens the public poll. Enabling storage later leaves this poll without a creator proof. |
| Direct link unavailable or unanswered | fails properly | Unknown ID shows “This poll is unavailable.” Service error or ten seconds without an answer on open or retry shows “Couldn't load the poll. Try again.” with retry. Successful retry shows the poll. |
| Public boundary and keyboard use | works | At 390 and 1280 px, keyboard users can complete creation and sharing and see focus. Interactive targets are at least 44 by 44 CSS px. The form asks only for question and option text. The public response contains only the specified snapshot fields, and poll text is displayed as text. No tokens appear in the link, logs or public payload. |

## Notes

- Depends on STR-0. Covers REQ-1 AC1–AC4, the publication and link parts of REQ-2 AC1–AC3, REQ-4 AC1 and initial-load AC3, creation-proof storage in REQ-5 AC1 and the corresponding REQ-6 access and privacy criteria.
- Implement the publish and public snapshot contracts in the [spec](../docs/spec.md#code-structure). Persist and read back creator proof before sending it. Freeze the publish key and payload across attempts, including when storage is blocked. Store private key digests and commit the publish receipt with the poll. Read revision and ordered per-option aggregates from one PostgreSQL statement. Include the supporting vote table constraints for that query. STR-2 adds vote writes.
- Extend the local sample-data command with a shareable poll and its URL. Exercise “0 votes”, “1 vote” and grouped totals against snapshot fixtures to verify US English formatting before the vote journey lands.
