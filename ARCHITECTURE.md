# Architecture

This document maps `dia-mcp`'s code and security invariants. It changes when module boundaries
or trust assumptions change, not on every commit. Empirical facts about Dia Browser live in
[docs/facts/dia-macos.md](docs/facts/dia-macos.md).

## Bird's-Eye View

`dia-mcp` uses a **Cross-OS-First** architecture separating client packaging, fail-closed
security enforcement, Cross-OS transports, and an orthogonal `PlatformAdapter` layer
(editable draw.io source: [docs/diagrams/architecture.drawio](docs/diagrams/architecture.drawio)):

![dia-mcp Cross-OS-First Multi-Agent Architecture](docs/diagrams/architecture.drawio.svg)

- **Cross-OS Core Transports:** `extension-nmh` (primary live, scaffolded for `v0.5`),
  `cdp-isolated` (`--remote-debugging-pipe`, `v0.5`), and `cdp-attach` (`v0.1` HTTP `/json/list`
  discovery only; full WebSocket CDP in `v0.5`).
- **Orthogonal `PlatformAdapter` (`packages/drivers/src/platform/`):** isolates OS packaging
  (macOS `.app`, Windows MSIX `TheBrowserCompany.Dia_*` + standalone fallback), IPC primitives
  (`unix-socket` vs `named-pipe`), Native Messaging Host paths/Registry keys, graceful quit
  (`SIGTERM` vs `WM_CLOSE`), and optional OS enhancers (`Dia.sdef` AppleScript on macOS).
- Empirical facts live in [docs/facts/dia-macos.md](docs/facts/dia-macos.md) and
  [docs/facts/dia-windows.md](docs/facts/dia-windows.md).

## Design Invariants

### 1. Fail-Closed Security Inside the MCP Server
Client-side lifecycle hooks (e.g., Antigravity `PreToolUse`, Claude `hooks/hooks.json`, Cursor
`hooks/hooks.json`) are treated strictly as a UX confirmation and argument-clamping layer.
Every tool invocation flows through `PolicyEnforcementPoint` in `@dia-mcp/core`, which fails
closed on kill-switch activation, forbidden URL schemes, cross-profile access, sensitive domain
denylists, and risk-tier restrictions.

### 2. Zero Unauthenticated Loopback TCP Ports by Default
- **Tier 1 (`applescript`):** Zero-config read/topology access via `Dia.sdef` governed by macOS
  TCC Automation permission.
- **Tier 2 (`extension-nmh`):** Recommended live-session mode (v0.5 roadmap). Communicates over
  Chrome Native Messaging stdio into a `0600` Unix domain socket instead of exposing `127.0.0.1:9222`.
- **Tier 3A (`cdp-isolated`):** Launches a dedicated dev profile over `--remote-debugging-pipe`
  (anonymous FDs) for testing, tracing, and cookie mutations without touching daily logins.
- **Tier 3B (`cdp-live`):** Opt-in power mode using an explicit non-default loopback port (never
  `--remote-debugging-port=0`, since Dia does not write `DevToolsActivePort`).

### 3. Single Source of Truth for Multi-Agent Platforms
- Canonical skills live once in `skills/` following the `agentskills.io` format (`SKILL.md`).
- Shared metadata, rules, and icon live in `adapters/shared/`.
- `scripts/build-adapters.mjs` generates thin client adapters for Antigravity, Claude, Cursor,
  and Codex, and CI fails (`pnpm adapters:check`) if generated output drifts.

### 4. Untrusted Content Framing & Secret Hygiene
All page-derived content is sanitized and wrapped inside per-session random 128-bit nonce tags
(`<dia_untrusted_page nonce="...">`). Embedded attempts to close that tag are neutralized.
Cookies (`HttpOnly`/`Secure`), auth headers, and common secret tokens are redacted by default.
Audit entries store SHA-256 argument digests and link sequentially via `prevHash` -> `entryHash`.
