# BUG-11 — Match the editor's saving, retry, and closed states
Severity: low
Category: visual
Requirements: REQ-5 AC3
Visible: yes
Product: yes
Files: frontend/app/p/**, frontend/app/globals.css, frontend/e2e/**
Status: backlog

## What

Show the approved spinner alongside “Saving…”. Use “Try again” for a failed save with the draft retained. For a creator opening a poll after the first vote, show the disabled Edit poll button and its helper text.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Save pending or failed at 390 and 1280 pixels | fails properly | The spinner and retry label match the mockup and the existing save and retry behavior works. |
| A creator opens a poll after voting starts | works | The mockup's disabled edit control and explanation are visible. |

## Notes

STR-4 QA compared all three states with the approved mockup at both widths.
