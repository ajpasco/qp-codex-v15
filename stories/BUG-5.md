# BUG-5 — Match public poll loading and error states
Severity: low
Category: visual
Requirements: REQ-4 AC3
Visible: yes
Product: yes
Files: frontend/app/p/**, frontend/app/globals.css, frontend/e2e/**
Status: backlog

## What

Match the approved loading, error and unavailable designs for a public poll. Restore the state icons and use the approved “Try again” label and error heading.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Slow, failed and unavailable public poll | fails properly | Each state uses the approved icons and copy. The retry action still opens a poll after service recovers. |

## Notes

The STR-1 QA screenshots show the current states at 390 and 1280 pixels.

STR-3 QA reproduced the missing status icons and loading spinner, plus the different failed-load heading and Retry label, at both widths. Check a terminal 404 after a live refresh as well as a directly opened unavailable link.
