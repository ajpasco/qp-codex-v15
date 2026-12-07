# BUG-9 — Recheck creator access after a temporary storage error
Severity: medium
Category: prd
Requirements: REQ-2 AC1, REQ-5 AC1
Visible: yes
Product: yes
Files: frontend/app/_components/**, frontend/lib/**, frontend/e2e/**
Status: backlog

## What

Distinguish a temporary proof read failure from missing proof on the publication confirmation. After storage recovers, show the access message that matches the browser's retained proof.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Browser retains proof but one post-publication read fails | edge | Once a subsequent read verifies proof, the share confirmation shows the creator access hint. |
| Proof is cleared before confirmation | edge | The share confirmation shows that edit and delete access is unavailable. |

## Notes

STR-4 review reproduced a persistent no-access warning after one failed storage read, even though the browser could manage the poll.
