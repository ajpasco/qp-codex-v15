# BUG-2 — Flag duplicate options consistently
Severity: medium
Category: prd
Requirements: REQ-1 AC2–AC3
Visible: yes
Product: yes
Files: frontend/lib/**, frontend/e2e/**
Status: backlog

## What

Match the API's case comparison for valid option text. A field with an invalid line break should not make another valid option appear duplicated.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Greek sigma and final sigma | fails properly | Publishing stays on the form and flags the duplicate before the request. |
| Invalid multiline North and valid North | fails properly | The multiline field shows its line error and the valid field has no duplicate error. |

## Notes

The STR-1 review and QA reproduced both cases.
