# dia-mcp

**Security-first Dia Browser MCP server & multi-agent plugin suite** — works natively with
**Google Antigravity**, **Anthropic Claude (Code & Desktop)**, **OpenAI Codex / GPT**, and **Cursor**.

[![CI](https://github.com/Mike20403/dia-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Mike20403/dia-mcp/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20.10-brightgreen.svg)](package.json)

> **Status:** `v0.1.0` Foundation — Tier 1 macOS AppleScript (`Dia.sdef`) driver, fail-closed
> security kernel, MCP server CLI, MV3 companion extension scaffold, and single-source-of-truth
> multi-agent adapters.

---

## Why `dia-mcp`?

Existing Dia MCP servers each solve one slice while leaving critical gaps: no accessibility tree,
single-tab focus theft, unauthenticated loopback TCP port `9222`, or fragile DOM scrapers tied to
deprecated Dia internals. `dia-mcp` combines:

- **3-Tier Transport Architecture** — zero unauthenticated TCP ports by default:
  | Tier | Backend | Status | Purpose |
  | --- | --- | --- | --- |
  | **Tier 1** | macOS AppleScript (`Dia.sdef`) | **v0.1** | Zero-config profiles, windows, tabs (incl. sleeping/pinned) |
  | **Tier 2** | MV3 Extension + Native Messaging (`0600` Unix socket) | Scaffolded (v0.5) | Live logged-in session control, zero restart, zero TCP port |
  | **Tier 3A** | Isolated CDP (`--remote-debugging-pipe`) | v0.5 roadmap | Dev/QA/Perf traces without touching personal logins |
  | **Tier 3B** | Managed Live CDP (opt-in port, e.g. `9333`) | v0.5 roadmap | Multi-tab background agent windows + tab-loss backup |
- **Fail-Closed Security Kernel (`@dia-mcp/core`)** — lives inside the MCP server itself (never
  relies solely on client hooks):
  - `KILL_SWITCH` file guard (`dia-mcp kill` / `dia-mcp resume`)
  - Strict URL scheme firewall (allows `http:`/`https:`, hard-blocks `file:`, `javascript:`, `data:`, `chrome:`, `dia:`)
  - Built-in sensitive domain denylist (password managers, IdPs, payment checkouts)
  - Strict profile lock (prevents cross-profile leakage between Work and Personal)
  - Per-session 128-bit random nonce `<dia_untrusted_page nonce="...">` framing against indirect prompt injection
  - Automatic cookie, header, and secret regex redaction (Bearer, JWT, `ghp_`, `sk_live_`, `AKIA`, `xox*`)
  - SHA-256 hash-chained audit entries (argument hashes only, zero raw secrets)
- **Multi-Agent by Design (No Vendor Lock-In)** — one core MCP server + canonical `agentskills.io`
  skills + generated thin adapters for Antigravity, Claude, Cursor, and Codex.

---

## Multi-Agent Quick Install

```bash
# Inspect your local Dia environment (metadata-only, never prints cookies/URLs)
npx dia-mcp doctor --json

# Preview configuration writes for any supported agent client
dia-mcp install --client antigravity --dry-run
dia-mcp install --client claude --dry-run
dia-mcp install --client codex --dry-run
dia-mcp install --client cursor --dry-run
dia-mcp install --client all --dry-run
```

### Universal Agent Skills (`agentskills.io`)

```bash
npx skills add Mike20403/dia-mcp
```

### Platform Adapters Included

| Platform | Adapter Path | Contents |
| --- | --- | --- |
| **Google Antigravity** | `adapters/antigravity/` | `plugin.json`, `mcp_config.json`, root `hooks.json`, `rules/AGENTS.md`, `skills/`, `assets/logo.svg` |
| **Claude Code** | `adapters/claude/` | `.claude-plugin/plugin.json`, `.mcp.json`, `hooks/hooks.json`, `CLAUDE.md`, `skills/` |
| **Cursor** | `adapters/cursor/` | `.cursor-plugin/plugin.json`, `mcp.json`, `rules/dia-browser.mdc`, `hooks/hooks.json`, `skills/` |
| **OpenAI Codex** | `adapters/codex/` | `config.toml.snippet`, `AGENTS.md`, `skills/` |

---

## Toolset Presets

Control token budget with `--profile` or `--toolsets`:

| Preset | Purpose |
| --- | --- |
| `slim` | Minimal core (`status`, `profile_list`, `tab_list`, `policy_check`, `hitl_handoff`, `toolset_manage`) |
| `standard` *(default)* | Core + navigation & safe observation tools |
| `devtools` | Standard + console, network, emulation, storage, performance tracing |
| `dia-power` | Standard + Dia tab groups & multi-tab context synthesis |
| `full` | All toolsets including experimental opt-in capabilities |

---

## Development

```bash
git clone https://github.com/Mike20403/dia-mcp.git
cd dia-mcp
pnpm install
pnpm check
```

See [AGENTS.md](AGENTS.md), [ARCHITECTURE.md](ARCHITECTURE.md), [docs/facts/dia-macos.md](docs/facts/dia-macos.md),
[CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), and [RELEASING.md](RELEASING.md).

## Roadmap

- **v0.1 (Now):** Governance, fail-closed security kernel, Tier 1 AppleScript driver, MCP server CLI, multi-agent adapters, MV3 extension scaffold, CI/Release pipelines.
- **v0.5:** Full Tier 2 Native Messaging Unix socket bridge (`LOCAL_PEERCRED` + HMAC), Tier 3A isolated `--remote-debugging-pipe` CDP pool, AXTree snapshots with `uid` diffs, `dia_click`/`dia_form_fill`, in-memory screenshot password masking.
- **v1.0:** Background agent windows + 10s AppleScript tab backup, DevTools perf traces (CWV), network mocking, signed releases (Cosign + SBOM), MCP Registry publication.

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
