# BUG-8 — Keep vote submission progress readable
Severity: medium
Category: visual
Requirements: REQ-3 AC2
Visible: yes
Product: yes
Files: frontend/app/p/**, frontend/app/globals.css, frontend/e2e/**
Status: backlog

## What

Keep “Submitting vote…” readable while the pointer remains over the disabled button, and include the progress indicator from the approved mockup.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Click Submit vote and delay the vote response at 390 and 1280 pixels | works | The disabled button's progress text stays readable with the pointer over it, and the progress spinner is present. |

## Notes

STR-2 QA measured 1.13:1 text contrast while hovered and reported the missing spinner at both widths.
