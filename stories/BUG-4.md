# BUG-4 — Match the publishing retry screen
Severity: low
Category: visual
Requirements: REQ-1 AC4
Visible: yes
Product: yes
Files: frontend/app/_components/create-poll.tsx, frontend/app/globals.css, frontend/e2e/**
Status: backlog

## What

The approved mockup labels the retry action “Try again” and shows editable entries. The build labels it “Publish poll” and locks the fields. Keep the spec's requirement that a retry of the pending publication reuses its original submission key and payload.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Service error after publish | fails properly | The action and field states follow the agreed retry design and a retry of the pending publication remains idempotent. |

## Notes

See STR-1 QA and the approved failed-publication mockup. Confirm how editing interacts with a pending publication before changing that behavior.
