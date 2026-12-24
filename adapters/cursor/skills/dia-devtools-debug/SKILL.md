---
name: dia-devtools-debug
description: Triage web application bugs in Dia Browser using dia-mcp diagnostics, capability checks, and safe redaction defaults.
---

# Dia DevTools Debugging

1. Confirm active transport tiers with `dia_session_status`. Remember Tier 1 (`applescript`) supports topology only; CDP/Extension capabilities require Tier 2 or Tier 3.
2. Respect known Dia constraints documented in `docs/facts/dia-macos.md` (use viewport emulation instead of window resizing; do not request heap snapshots).
3. Keep cookie/header redaction enabled when inspecting network or storage metadata.
