# AGENTS.md

`dia-mcp` is a security-first, multi-agent Model Context Protocol (MCP) server and plugin suite
for Dia Browser on macOS. It interacts with real browser sessions, so a mistake here can leak
cookies, cross profiles, or disrupt someone's active tabs. These rules apply to people and AI
agents alike. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup and pull request expectations.

## Never

- Never read live user data from `~/Library/Application Support/Dia/User Data/` (cookies,
  SQLCipher databases, history, bookmarks, or `Dia Safe Storage` Keychain items) from tests,
  scripts, or automated checks.
- Never start, quit, restart, or kill a running `/Applications/Dia.app` process from a test or
  automated script. Always mock `OsascriptRunner` and CDP transports in unit tests.
- Never bypass or weaken the fail-closed Policy Enforcement Point (`packages/core/src/policy/`),
  URL scheme firewall, secret redactor, or `KILL_SWITCH` guard.
- Never treat plugin hooks (`hooks.json`) as the sole security boundary. Hooks provide UX
  confirmations (`force_ask`) and argument clamping; hard enforcement belongs in the MCP server.
- Never add code that solves, clicks through, waits out, or bypasses CAPTCHAs, 2FA prompts,
  anti-bot checks, or payment gates. Always hand back to the human via `dia_hitl_handoff`.
- Never log raw cookies, passwords, auth headers, bearer tokens, or full page bodies in audit
  logs or `dia-mcp doctor --json`.
- Never hand-edit generated files inside `adapters/{antigravity,claude,cursor,codex}/`. Edit
  `adapters/shared/` or `skills/` and run `pnpm adapters:build`.

## Repository Layout

- `packages/core` — Zero-I/O security & policy kernel (`@dia-mcp/core`): PEP, scheme firewall,
  domain policy, profile lock, IPI untrusted nonce framing, secret redactor, SHA-256 hash-chained
  audit log.
- `packages/drivers` — Hexagonal browser transport adapters (`@dia-mcp/drivers`): Tier 1 macOS
  AppleScript (`Dia.sdef`) driver + capability-based `TransportRouter`.
- `packages/mcp-server` — Publishable CLI & MCP server (`dia-mcp`): toolset presets, MCP
  annotations, `doctor`, `kill`/`resume`, and multi-agent `install` command.
- `packages/extension` — Optional MV3 Companion Extension + Native Messaging Host installer.
- `skills/` — Canonical `agentskills.io` progressive-disclosure skills shared across all clients.
- `adapters/` — Thin platform manifests generated from `adapters/shared/` via
  `scripts/build-adapters.mjs`.
- `docs/facts/` — Empirical facts measured against real Dia builds.

## Working Rules

1. **Red before green:** Before changing behavior, write or identify a test that fails against
   the current code, then make it pass.
2. **Run all checks before finishing:**
   ```bash
   pnpm check
   ```
   This runs `biome check .`, `tsc --noEmit`, `vitest run`, workspace builds, and
   `pnpm adapters:check`.
3. **Platform-agnostic core:** Keep agent-specific manifests and hook contracts strictly inside
   `adapters/`. Never import Antigravity, Claude, Cursor, or Codex specifics into `packages/core`.
4. **Update facts honestly:** When Dia changes behavior across versions, record the measured
   version and evidence in `docs/facts/dia-macos.md` before changing driver code.
