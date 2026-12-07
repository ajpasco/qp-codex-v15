# BUG-13 — Show the spinner while deleting a poll
Severity: low
Category: visual
Requirements: REQ-5 AC4
Visible: yes
Product: yes
Files: frontend/app/p/**, frontend/app/globals.css, frontend/e2e/**
Status: backlog

## What

Show the approved spinner beside “Deleting…” while keeping the confirmation control disabled.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Delay deletion at 390 and 1280 pixels | edge | The spinner and pending label appear together and the control stays disabled. |

## Notes

STR-5 QA saw the disabled label alone at both widths.
