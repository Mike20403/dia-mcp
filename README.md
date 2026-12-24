<div align="center">
  <img
    src="https://raw.githubusercontent.com/Mike20403/dia-mcp/main/.github/media/banner.png"
    alt="dia-mcp — Security-first Dia Browser MCP server and multi-agent plugin suite for Antigravity, Claude, Codex, and Cursor"
    width="100%"
  />
  <br />
  <h1>dia-mcp</h1>
  <p>
    <strong>Security-first Dia Browser MCP server &amp; multi-agent plugin suite.</strong>
    <br />
    Built for macOS Dia Browser and works natively across Antigravity, Claude, Codex, and Cursor.
  </p>

  <p>
    <a href="https://github.com/Mike20403/dia-mcp/actions/workflows/ci.yml"><img src="https://github.com/Mike20403/dia-mcp/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-5F5B9E.svg" alt="License: Apache-2.0" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D20.10-3EB489.svg" alt="Node >=20.10" />
    <img src="https://img.shields.io/badge/macOS-Dia%201.56%2B-E3AC38.svg" alt="macOS Dia 1.56+" />
    <img src="https://img.shields.io/badge/MCP-stdio-3A88C4.svg" alt="MCP stdio" />
  </p>

  <p>
    <a href="#quick-start">Quick Start</a> ·
    <a href="#client-configuration">Client Setup</a> ·
    <a href="#available-tools">Tools</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#security-model">Security</a> ·
    <a href="#roadmap">Roadmap</a>
  </p>
</div>

---

`dia-mcp` connects AI coding agents to **Dia Browser** on macOS through one platform-agnostic
Model Context Protocol (MCP) server, a fail-closed security kernel (`@dia-mcp/core`), and
generated thin adapters for every major agent platform.

Unlike existing Dia MCP servers that expose an unauthenticated `127.0.0.1:9222` debugging port,
steal window focus, or scrape undocumented Dia internals, `dia-mcp` starts with zero open TCP
ports, isolates Personal and Work profiles strictly, wraps page data in per-session random
nonces, and keeps one shared source of truth for skills, rules, and manifests.

> **Status:** `v0.1.0` Foundation — Tier 1 AppleScript (`Dia.sdef`) driver, fail-closed policy
> engine, CLI installer & diagnostics, MV3 companion extension scaffold, and 4 generated agent
> adapters. See the [Roadmap](#roadmap) for `v0.5` and `v1.0` milestones.

---

## Quick Start

Requires **macOS**, **Dia Browser**, and **Node.js `>=20.10.0`**.

```bash
# Run metadata-only diagnostics (never prints cookies, URLs, or tokens)
dia-mcp doctor --json

# Preview installation paths for all supported agent platforms
dia-mcp install --client all --dry-run

# Start the MCP server directly over stdio
dia-mcp serve --profile standard
```

Or install from source while `v0.1.0` is pre-npm-publish:

```bash
git clone https://github.com/Mike20403/dia-mcp.git
cd dia-mcp
pnpm install
pnpm build
node packages/mcp-server/dist/bin.js doctor --json
```

---

## Client Configuration

All four clients connect to the same `dia-mcp` server and share the same canonical skills in
[`skills/`](skills/). Pick the platform you use:

### Universal Agent Skills (`agentskills.io`)

```bash
npx skills add Mike20403/dia-mcp
```

<details>
<summary><strong>Google Antigravity</strong></summary>

Copy [`adapters/antigravity/`](adapters/antigravity/) into `~/.gemini/config/plugins/dia-mcp/`,
then enable it in **Customizations**.

Includes `plugin.json`, `mcp_config.json`, root `hooks.json` (`SessionStart` + `PreToolUse`
confirmation UX), `rules/AGENTS.md`, `assets/logo.svg`, and shared `skills/`.

```json
{
  "mcpServers": {
    "dia-mcp": {
      "command": "dia-mcp",
      "args": ["serve", "--profile", "standard"],
      "env": {
        "DIA_MCP_MODE": "read-only"
      }
    }
  }
}
```
</details>

<details>
<summary><strong>Claude Code &amp; Claude Desktop</strong></summary>

Use [`adapters/claude/`](adapters/claude/) (`.claude-plugin/plugin.json`, `.mcp.json`,
`hooks/hooks.json`, `CLAUDE.md`, `skills/`), or register the MCP server directly:

```bash
claude mcp add dia-mcp -- dia-mcp serve --profile standard
```

For Claude Desktop, add this entry to
`~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "dia-mcp": {
      "command": "dia-mcp",
      "args": ["serve", "--profile", "standard"],
      "env": {
        "DIA_MCP_MODE": "read-only"
      }
    }
  }
}
```
</details>

<details>
<summary><strong>Cursor</strong></summary>

Use [`adapters/cursor/`](adapters/cursor/) (`.cursor-plugin/plugin.json`, `mcp.json`,
`rules/dia-browser.mdc`, `hooks/hooks.json`, `skills/`), or merge this into
`~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "dia-mcp": {
      "command": "dia-mcp",
      "args": ["serve", "--profile", "standard"],
      "env": {
        "DIA_MCP_MODE": "read-only"
      }
    }
  }
}
```
</details>

<details>
<summary><strong>OpenAI Codex CLI &amp; App</strong></summary>

Append [`adapters/codex/config.toml.snippet`](adapters/codex/config.toml.snippet) to
`~/.codex/config.toml` and copy `skills/*` into `~/.agents/skills/`:

```toml
[mcp_servers.dia-mcp]
command = "dia-mcp"
args = ["serve", "--profile", "standard"]

[mcp_servers.dia-mcp.env]
DIA_MCP_MODE = "read-only"
```
</details>

---

## Available Tools

Every tool ships with explicit MCP annotations (`readOnlyHint`, `destructiveHint`,
`idempotentHint`, `openWorldHint`) and passes through the fail-closed Policy Enforcement Point.

### `v0.1.0` Core Tools

| Tool | Annotations | Description |
| --- | :---: | --- |
| `dia_session_status` | `read-only` | Inspect active transport tiers, policy mode, profile lock, toolset preset, and kill-switch state. |
| `dia_profile_list` | `read-only` | List Dia Browser profiles and tab counts via Tier 1 AppleScript (`Dia.sdef`). |
| `dia_tab_list` | `read-only` | List open Dia tabs (including pinned & sleeping tabs) scoped to the bound profile; wrapped in nonce tags. |
| `dia_policy_check` | `read-only` | Pre-flight evaluate whether a URL, risk tier, and profile pass the fail-closed PEP. |
| `dia_toolset_manage` | `read-only` | Inspect available toolset presets and registered tool metadata for token-budget control. |
| `dia_hitl_handoff` | `read-only` | Pause and request human action for login, 2FA, CAPTCHA, or payment steps. |

### Toolset Presets

| Preset | Enabled Toolsets | Best For |
| --- | --- | --- |
| `slim` | `core` | Minimal schema overhead for general coding agents |
| `standard` *(default)* | `core`, `nav`, `interact`, `observe` | Daily browsing & frontend verification |
| `devtools` | `standard`, `devtools` | Console, network, emulation, storage, performance traces |
| `dia-power` | `standard`, `dia-native` | Tab groups & multi-tab synthesis |
| `full` | All + `experimental` | Opt-in power users (paired with lazy loading) |

---

## Architecture

`dia-mcp` separates client packaging, security enforcement, and browser transports into three
clean planes:

```text
  Antigravity  |  Claude Code/Desktop  |  Codex/GPT  |  Cursor
  (adapters/antigravity, adapters/claude, adapters/codex, adapters/cursor)
                                |
                   MCP JSON-RPC (stdio)
                                v
  +-------------------------------------------------------------+
  | packages/mcp-server (dia-mcp)                               |
  |  Toolset Presets · MCP Annotations · CLI (doctor / install) |
  +-------------------------------------------------------------+
                                |
                                v
  +-------------------------------------------------------------+
  | packages/core (@dia-mcp/core) — Fail-Closed PEP             |
  |  Kill Switch · Profile Lock · Scheme Firewall · Domain Gate |
  |  IPI Nonce Framing · Secret/Cookie Redactor · Audit Chain   |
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

| Tier | Transport | Status | TCP Port | Purpose |
| --- | --- | :---: | :---: | --- |
| **Tier 1** | macOS AppleScript (`Dia.sdef`) | **v0.1** | None | Zero-config profiles, windows, and tab topology (incl. sleeping/pinned) |
| **Tier 2** | MV3 Extension + Native Messaging (`0600` Unix socket) | Scaffolded (`v0.5`) | None | Zero-restart live session control + Panic Stop button |
| **Tier 3A** | Isolated CDP (`--remote-debugging-pipe`) | `v0.5` | None | Dev/QA/perf tracing without touching personal logins |
| **Tier 3B** | Managed Live CDP (explicit port, e.g. `9333`) | `v0.5` | Loopback | Multi-tab background agent windows + AppleScript tab backup |

---

## Security Model

Client lifecycle hooks (`hooks.json`) are treated strictly as a UX layer for confirmation prompts
and argument clamping. All hard security boundaries live **fail-closed** inside
[`@dia-mcp/core`](packages/core/):

- **Emergency Kill Switch:** `dia-mcp kill` creates `$PLUGIN_DATA/KILL_SWITCH` (or
  `~/.dia-mcp/KILL_SWITCH`), halting every tool call immediately until `dia-mcp resume`.
- **URL Scheme Firewall:** Allows `http:` and `https:` (optional `about:blank`); hard-blocks
  `file:`, `javascript:`, `data:`, `blob:`, `chrome:`, `chrome-extension:`, `dia:`, `devtools:`,
  `view-source:`, and `ftp:`.
- **Sensitive Domain Denylist:** Blocks password managers, IdPs, and checkout flows by default
  (`*.1password.com`, `vault.bitwarden.com`, `accounts.google.com`, `*.okta.com`,
  `login.microsoftonline.com`, `checkout.stripe.com`, `*.paypal.com`).
- **Strict Profile Isolation:** Locks a session to a single Dia profile so Work and Personal tabs
  cannot leak across tasks.
- **Indirect Prompt Injection Framing:** Wraps page-derived output in per-session random 128-bit
  nonce tags (`<dia_untrusted_page nonce="...">`), neutralizing embedded closing-tag attempts,
  plus `stripHiddenText` for hidden DOM nodes, scripts, styles, and HTML comments.
- **Credential & Secret Redaction:** Redacts `HttpOnly`/`Secure` cookies, auth headers
  (`Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key`, `X-Auth-Token`, `X-CSRF-Token`), and
  common token patterns (Bearer, JWT, `ghp_`, `github_pat_`, `sk_live_`/`sk_test_`, `AKIA`, `xox*`).
- **Tamper-Evident Audit Log:** Records SHA-256 argument hashes linked via `prevHash` ->
  `entryHash` — never raw passwords, cookies, or page bodies.
- **Human Sovereignty:** Never solves, clicks through, or bypasses CAPTCHAs, 2FA, logins, or
  payment gates. Always hands back via `dia_hitl_handoff`.

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/Mike20403/dia-mcp/security/advisories/new).
See [SECURITY.md](SECURITY.md) for scope details.

---

## CLI & Configuration Reference

| Command | Description |
| --- | --- |
| `dia-mcp serve [--profile <preset>] [--bound-profile <name>]` | Start the MCP server over stdio. |
| `dia-mcp doctor [--json]` | Report Node, Dia.app version, kill switch, and verified `ArcCore` Native Messaging Host paths (metadata-only). |
| `dia-mcp install --client <antigravity\|claude\|codex\|cursor\|all> [--dry-run]` | Print or plan multi-agent client configuration. |
| `dia-mcp kill` / `dia-mcp resume` | Activate or clear the emergency kill switch. |
| `dia-mcp --version` / `dia-mcp --help` | Show version or usage help. |

| Environment Variable | Default | Description |
| --- | --- | --- |
| `DIA_MCP_MODE` | `read-only` | Policy mode: `read-only`, `supervised`, or `allowlist-only`. |
| `PLUGIN_DATA` | `~/.dia-mcp` | Directory storing `KILL_SWITCH` and runtime state. |

---

## Dia macOS Compatibility Notes

Empirical findings verified read-only against **Dia `1.63.0`** (Chromium `159.0.8154.113` /
`ArcCore.framework`) are tracked in [docs/facts/dia-macos.md](docs/facts/dia-macos.md):

- **AppleScript `tab` keyword collision:** `tabChar` must be declared outside `tell application "Dia"`.
- **Native Messaging Host paths:** Dia checks `~/Library/Application Support/Dia/User Data/NativeMessagingHosts/` *(note `/User Data/`)* and `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/`.
- **Tab creation quirk:** `chrome.tabs.create({ groupId })` is rejected; create first, then call `chrome.tabs.group()`.
- **No `DevToolsActivePort`:** Never launch with `--remote-debugging-port=0`; use explicit ports or `--remote-debugging-pipe`.
- **Known unsupported CDP commands:** `resize_page` (`Browser.setWindowBounds`) and `take_heapsnapshot` fail on Dia; `TransportRouter` reports structured errors cleanly.

---

## Development

```bash
git clone https://github.com/Mike20403/dia-mcp.git
cd dia-mcp
pnpm install
pnpm check   # lint + typecheck + test + build + adapters:check
```

| File | Purpose |
| --- | --- |
| [AGENTS.md](AGENTS.md) / [CLAUDE.md](CLAUDE.md) | Repository rules and `## Never` list for humans & AI agents |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Component boundaries and security invariants |
| [docs/facts/dia-macos.md](docs/facts/dia-macos.md) | Verified empirical facts for Dia on macOS |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Setup, red-before-green rule, and PR expectations |
| [RELEASING.md](RELEASING.md) | Tagging, guard checks, release artifacts, and OIDC publishing |
| [SECURITY.md](SECURITY.md) | Threat model scope and private vulnerability disclosure |

## Roadmap

- **v0.1 (Now):** Fail-closed security kernel, Tier 1 AppleScript (`Dia.sdef`) driver, CLI (`serve`, `doctor`, `kill`/`resume`, `install`), MV3 extension scaffold, 4 generated agent adapters, CI & Release pipelines.
- **v0.5:** Tier 2 Native Messaging Unix socket bridge (`LOCAL_PEERCRED` + HMAC), Tier 3A isolated `--remote-debugging-pipe` CDP pool, AXTree snapshots with `uid` diffs, `dia_click` / `dia_form_fill`, in-memory screenshot password masking.
- **v1.0:** Background agent windows + AppleScript tab backup, DevTools CWV perf traces, network mocking, Cosign-signed releases + SBOM, MCP Registry publication.

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE). Dia Browser is a trademark of The
Browser Company of New York / Atlassian; `dia-mcp` is an independent open-source project.
