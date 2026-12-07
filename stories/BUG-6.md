# BUG-6 — Match the type and share-field styling
Severity: low
Category: visual
Visible: yes
Product: yes
Files: frontend/app/globals.css, frontend/app/_components/share-poll.tsx, frontend/e2e/**
Status: backlog

## What

Match the approved type and share-field styling on the create and share screens. Keep long links visible and selectable on a phone.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Create and share at 390 and 1280 pixels | works | Typography and field styling match the agreed design and the user can copy the full URL. |

## Notes

STR-1 QA saw system fonts and a shaded, wrapping share field where the mockup used different fonts and a white, single-line field.

STR-2 QA also saw the system font on the ballot in place of Rubik for the question and Nunito Sans for the choices. Verify question wrapping and choice typography on the ballot at both widths when fixing the shared fonts.

STR-3 QA reproduced the system-font mismatch on the live and stale tally, including different question wrapping at 390 and 1280 pixels. Include both tally states in the typography check.

STR-4 QA found the same font mismatch in the edit form. Include the editor at both widths.

STR-5 QA found the same font mismatch in deletion confirmation and success. Include both states at 390 and 1280 pixels.
