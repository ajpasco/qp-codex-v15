# BUG-3 — Move focus when the option list changes
Severity: medium
Category: prd
Requirements: REQ-6 AC1
Visible: yes
Product: yes
Files: frontend/app/_components/create-poll.tsx, frontend/e2e/**
Status: backlog

## What

Match the approved keyboard behavior. Focus the new field after adding an option and an adjacent field after removing one.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Keyboard add and remove at 390 and 1280 pixels | works | The expected option field receives visible focus and is ready for input. |

## Notes

STR-1 QA found that focus stayed on Add or dropped to the page. Compare the approved creation mockup and QA keyboard screenshots.
