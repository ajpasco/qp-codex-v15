# BUG-14 — Accept browser writes at a configured default-port origin
Severity: high
Category: deploy
Requirements: REQ-6 AC4
Visible: no
Product: no
Files: backend/app/settings.py, backend/app/routers/polls.py, backend/tests/**
Status: planned

## What

If the configured public HTTPS origin explicitly includes port 443, browsers omit that port in the Origin header. Quick Poll accepts the setting at startup, but compares it literally and returns 403 to same-origin writes. Compare origins in the browser's serialized form while keeping cross-origin writes rejected. A non-default port still distinguishes origins.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Configure an HTTPS public origin with port 443 and publish from its serialized browser origin | works | Same-origin publication succeeds and the share link works. |
| Send a write from another host, scheme, or non-default port | fails properly | The existing origin gate rejects the mutation. |
| Run against an allowed development loopback with a non-default port | edge | Writes from the matching port still work, and another port is rejected. |

## Notes

The batch reviewer reproduced the 403 with the accepted configured value https://poll.test:443 and Origin https://poll.test. Read .pod/reports/quick-poll-batch-review-20261207T011957Z.md. Keep startup validation and the same-origin guard intact. This repair does not change the selected host, deployment scope, or PRD.
