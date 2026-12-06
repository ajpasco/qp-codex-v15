# Quick Poll mockup findings

Source: `.pod/reports/product-prd-check-20261206T193021Z.md`.

## Explain unavailable voting in the creator view

Status: Fixed and verified in Chromium at 390 and 1280 pixels. The formal PRD recheck is paused at the founder’s request.

- Sections: `manage-poll`, `edit-saved`, `ballot`. Widths: 390 and 1280 pixels.
- REQ-3 AC5. When the browser can read saved creator proof but cannot save a new voting marker, the creator ballot rejects submission without explaining why. Use the same warning and disabled voting state as the public ballot, while retaining the tally and creator controls. The prior public voting and pre-publication warning findings are resolved. Exercise readable but unwritable site data, restored writes, and a retained vote through the same rendering path at both widths.
- Severity: medium
- Category: prd

The orchestrator verified rendered gaps of at least 8px and targets of at least 44px with no horizontal overflow at 375, 390, 768, 1024, 1280 and 1440 pixels in Chromium.
