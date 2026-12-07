# BUG-16 — Keep publication progress readable
Severity: medium
Category: visual
Requirements: REQ-1 AC4
Visible: yes
Product: yes
Files: frontend/app/_components/create-poll.tsx, frontend/app/globals.css, frontend/e2e/**
Status: backlog
Workaround: Move the pointer off the button to read the pending label.

## What

Keep “Publishing…” readable while the pointer stays over the disabled button and show the approved spinner beside it. Keep repeat submission disabled.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Hold a publication response while the pointer remains over the button at 390 and 1280 pixels | edge | The label stays visible with adequate contrast and the spinner is visible. The button remains disabled. |
| Let publication succeed or fail | works | The pending state ends and the appropriate confirmation or retry appears. |

## Notes

Batch QA at 8b3c352 measured 1.13:1 contrast with the pointer over the pending button. It captured the missing spinner and disabled label at both widths. Compare with the related voting state in BUG-8.
