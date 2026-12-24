# Architecture

This document maps `dia-mcp`'s code and security invariants. It changes when module boundaries
or trust assumptions change, not on every commit. Empirical facts about Dia Browser live in
[docs/facts/dia-macos.md](docs/facts/dia-macos.md).

## Bird's-Eye View

`dia-mcp` separates browser capabilities, security enforcement, and AI client packaging into
three clean planes:

```text
  Antigravity  |  Claude Code/Desktop  |  Codex/GPT  |  Cursor
  (adapters/antigravity, adapters/claude, adapters/codex, adapters/cursor)
                                |
                   MCP JSON-RPC (Stdio / SHTTP)
                                v
  +-------------------------------------------------------------+
  | packages/mcp-server (dia-mcp)                               |
  |  Toolset Presets | MCP Annotations | CLI (doctor/install)   |
  +-------------------------------------------------------------+
                                |
                                v
  +-------------------------------------------------------------+
  | packages/core (@dia-mcp/core) — Fail-Closed PEP             |
  |  Kill Switch | Profile Lock | Scheme Firewall | Domain Gate |
  |  IPI Nonce Framing | Secret/Cookie Redactor | Audit Chain   |
  +-------------------------------------------------------------+
                                |
                                v
  +-------------------------------------------------------------+
  | packages/drivers (@dia-mcp/drivers) — 3-Tier Router         |
  |  Tier 1: AppleScript (Dia.sdef) — zero-config topology      |
  |  Tier 2: MV3 Extension + Native Messaging (0600 Unix sock)  |
  |  Tier 3A: Isolated CDP (--remote-debugging-pipe, 0 TCP)     |
  |  Tier 3B: Managed Live CDP (opt-in explicit port, e.g. 9333)|
  +-------------------------------------------------------------+
```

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
