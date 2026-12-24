<div align="center">
  <img
    src="https://raw.githubusercontent.com/Mike20403/dia-mcp/main/.github/media/banner.png"
    alt="dia-mcp — Security-first Dia Browser MCP server"
    width="100%"
  />
</div>

# dia-mcp

[![CI](https://github.com/Mike20403/dia-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Mike20403/dia-mcp/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-5F5B9E.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20.10-3EB489.svg)](package.json)
[![OS](https://img.shields.io/badge/OS-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-E3AC38.svg)](ARCHITECTURE.md)

`dia-mcp` lets AI coding agents (Antigravity, Claude, Codex, and Cursor) connect to **Dia Browser** through a single Model Context Protocol (MCP) server and companion CLI. It enforces fail-closed security policies inside the server itself so browser access stays isolated, redacted, and auditable across every client.

[Architecture](ARCHITECTURE.md) | [Security](SECURITY.md) | [Skills](skills/) | [Changelog](CHANGELOG.md) | [Contributing](CONTRIBUTING.md)

## Key features

- **Multi-agent ready**: One MCP server with generated native adapters for Google Antigravity, Claude Code & Desktop, OpenAI Codex, and Cursor.
- **Security-first defaults**: Runs in `read-only` mode with an emergency kill switch, URL scheme firewall, sensitive domain denylist, profile isolation, nonce-framed untrusted output, and secret redaction.
- **Cross-OS design**: Shared transport and CLI layers across macOS, Windows, and Linux, with optional OS-specific enhancers isolated cleanly from the core.
- **Token-efficient toolsets**: Composable `--profile` presets (`slim`, `standard`, `devtools`, `dia-power`, `full`) and full MCP tool annotations.

## Security & Disclaimers

`dia-mcp` can expose browser tab metadata and page content from your local Dia Browser instance to connected MCP clients. Avoid granting access to sensitive profiles you do not want shared with an AI model.

By default, `dia-mcp` starts in **`read-only`** mode, opens zero TCP ports, and never attempts to bypass logins, 2FA, CAPTCHAs, or payment gates. Run `dia-mcp kill` at any time to halt all tool calls immediately. See [SECURITY.md](SECURITY.md) for the full threat model and private vulnerability reporting.

## Requirements

- **Node.js** `>=20.10.0`
- **Dia Browser** on macOS or Windows (Chromium/Chrome fallback on Linux)
- Any MCP-compatible client (Antigravity, Claude Code/Desktop, Codex, Cursor, etc.)

## Getting started

**Standard config** works in most MCP clients:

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

### Client setup

<details>
<summary><strong>Google Antigravity</strong></summary>

Copy [`adapters/antigravity/`](adapters/antigravity/) to `~/.gemini/config/plugins/dia-mcp/` and enable it in **Customizations**. Bundles `plugin.json`, `mcp_config.json`, `hooks.json`, `rules/AGENTS.md`, and shared `skills/`.
</details>

<details>
<summary><strong>Claude Code &amp; Claude Desktop</strong></summary>

```bash
claude mcp add dia-mcp -- dia-mcp serve --profile standard
```

Or use the plugin bundle in [`adapters/claude/`](adapters/claude/), or paste the standard JSON config into `claude_desktop_config.json`.
</details>

<details>
<summary><strong>Cursor</strong></summary>

Use [`adapters/cursor/`](adapters/cursor/) or merge the standard JSON config into `~/.cursor/mcp.json`.
</details>

<details>
<summary><strong>OpenAI Codex</strong></summary>

Add [`adapters/codex/config.toml.snippet`](adapters/codex/config.toml.snippet) to `~/.codex/config.toml`:

```toml
[mcp_servers.dia-mcp]
command = "dia-mcp"
args = ["serve", "--profile", "standard"]

[mcp_servers.dia-mcp.env]
DIA_MCP_MODE = "read-only"
```
</details>

### Your first prompt

> Check `dia_session_status`, list my Dia profiles, and show the open tabs in my Work profile.

## Skills

Install the shared [`agentskills.io`](skills/) workflow skills into 20+ supported agents:

```bash
npx skills add Mike20403/dia-mcp
```

## Tools

Available in `v0.1.0` (all tools include `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint` annotations):

| Tool | Tier | Description |
| --- | :---: | --- |
| `dia_session_status` | `read-only` | Check active transport tiers, policy mode, profile lock, toolset preset, and kill-switch state. |
| `dia_profile_list` | `read-only` | List available Dia Browser profiles and tab counts. |
| `dia_tab_list` | `read-only` | List open tabs scoped to the bound profile, framed in session nonce tags. |
| `dia_policy_check` | `read-only` | Pre-flight check whether a URL, risk tier, and profile pass the fail-closed policy engine. |
| `dia_toolset_manage` | `read-only` | Inspect available toolset presets and registered tool metadata. |
| `dia_hitl_handoff` | `read-only` | Pause and request human action for login, 2FA, CAPTCHA, or payment steps. |

Select toolsets with `--profile`: `slim`, `standard` *(default)*, `devtools`, `dia-power`, or `full`.

## CLI & Configuration

| Command | Description |
| --- | --- |
| `dia-mcp serve [--profile <preset>] [--bound-profile <name>]` | Start the MCP server over stdio. |
| `dia-mcp doctor [--json]` | Run metadata-only diagnostics (never prints cookies, URLs, or tokens). |
| `dia-mcp install --client <antigravity\|claude\|codex\|cursor\|all> [--dry-run]` | Print client setup plans and target paths. |
| `dia-mcp kill` / `dia-mcp resume` | Activate or clear the emergency kill switch. |

| Environment Variable | Default | Description |
| --- | --- | --- |
| `DIA_MCP_MODE` | `read-only` | Policy mode: `read-only`, `supervised`, or `allowlist-only`. |
| `DIA_CDP_PORT` | `9333` | Loopback port used by opt-in CDP discovery. |
| `DIA_CDP_HOST` | `127.0.0.1` | Host for opt-in CDP discovery. |
| `PLUGIN_DATA` | `~/.dia-mcp` | Directory storing runtime state and `KILL_SWITCH`. |

## Architecture

`dia-mcp` separates client adapters, a fail-closed security kernel, cross-OS transports, and an orthogonal OS adapter layer:

<p align="center">
  <img
    src="https://raw.githubusercontent.com/Mike20403/dia-mcp/main/docs/diagrams/architecture.drawio.svg"
    alt="dia-mcp architecture diagram"
    width="100%"
  />
</p>

See [ARCHITECTURE.md](ARCHITECTURE.md), the editable [draw.io source](docs/diagrams/architecture.drawio), and platform notes for [macOS](docs/facts/dia-macos.md) and [Windows](docs/facts/dia-windows.md).

## Development

```bash
git clone https://github.com/Mike20403/dia-mcp.git
cd dia-mcp
pnpm install
pnpm check
```

## Contributing & License

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md), and [RELEASING.md](RELEASING.md).

Licensed under [Apache-2.0](LICENSE). Dia Browser is a trademark of The Browser Company of New York / Atlassian; `dia-mcp` is an independent open-source project.
