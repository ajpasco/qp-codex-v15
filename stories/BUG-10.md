# BUG-10 — Confirm a saved edit on the ballot
Severity: medium
Category: visual
Requirements: REQ-5 AC2, REQ-6 AC1
Visible: yes
Product: yes
Files: frontend/app/p/**, frontend/app/globals.css, frontend/e2e/**
Status: backlog

## What

Show and announce “Changes saved” when an edit returns the creator to the published ballot. Match the confirmation in the approved mockup.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Change only one option and save at 390 and 1280 pixels | works | The revised option appears at the same link and the creator gets visible, accessible confirmation. |

## Notes

The STR-4 reviewer found that an option-only edit can leave the focused question heading unchanged. The ballot gives no explicit success status in this case.
