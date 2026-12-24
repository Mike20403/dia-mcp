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
- **Security-first defaults**: Runs in `read-only` mode with an emergency kill switch, URL scheme firewall, sensitive domain denylist, cross-origin taint tracking, profile isolation, nonce-framed untrusted output, secret redaction, and hash-chained audit logs.
- **Cross-OS design**: Shared core transports (MV3 Extension + Native Messaging IPC, isolated `--remote-debugging-pipe` CDP, opt-in attach CDP) decoupled from OS adapters for macOS, Windows, and Linux.
- **Token-efficient toolsets**: 37 tools grouped into composable `--profile` presets (`slim`, `standard`, `devtools`, `dia-power`, `full`), plus incremental AXTree snapshot diffs, MCP resources, and reusable prompts.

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

```bash
dia-mcp install --client antigravity
```

Installs [`adapters/antigravity/`](adapters/antigravity/) to `~/.gemini/config/plugins/dia-mcp/` (includes `plugin.json`, `mcp_config.json`, `hooks.json` with `SessionStart` / `PreToolUse` / `Stop`, `rules/AGENTS.md`, and 6 shared `skills/`). Enable it in **Customizations**.
</details>

<details>
<summary><strong>Claude Code &amp; Claude Desktop</strong></summary>

```bash
claude mcp add dia-mcp -- dia-mcp serve --profile standard
```

Or run `dia-mcp install --client claude` to install the plugin bundle / merge into `claude_desktop_config.json`.
</details>

<details>
<summary><strong>Cursor</strong></summary>

```bash
dia-mcp install --client cursor
```

Safely merges `mcpServers["dia-mcp"]` into `~/.cursor/mcp.json` without overwriting existing servers and copies `dia-browser.mdc` rules.
</details>

<details>
<summary><strong>OpenAI Codex</strong></summary>

```bash
dia-mcp install --client codex
```

Idempotently appends `[mcp_servers.dia-mcp]` to `~/.codex/config.toml` and copies shared `skills/*` into `~/.agents/skills/`.
</details>

### Your first prompt

> Check `dia_session_status`, list my Dia profiles, and take an accessibility snapshot of the active tab.

## Skills

Install all 6 shared [`agentskills.io`](skills/) workflow skills into 20+ supported agents:

```bash
npx skills add Mike20403/dia-mcp
```

## Tools

37 tools across 6 toolsets (all include `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint` annotations):

| Toolset | Tools |
| --- | --- |
| `core` | `dia_session_status`, `dia_session_connect`, `dia_session_launch_isolated`, `dia_session_close`, `dia_profile_list`, `dia_tab_list`, `dia_policy_check`, `dia_toolset_manage`, `dia_hitl_handoff` |
| `nav` | `dia_tab_open`, `dia_tab_close`, `dia_navigate`, `dia_wait_for`, `dia_dialog_handle` |
| `interact` | `dia_click`, `dia_type`, `dia_form_fill`, `dia_press_key`, `dia_scroll`, `dia_file_upload`, `dia_evaluate_js` |
| `observe` | `dia_snapshot`, `dia_read_content`, `dia_screenshot`, `dia_element_inspect`, `dia_a11y_audit` |
| `devtools` | `dia_console_list`, `dia_network_list`, `dia_network_inspect`, `dia_network_mock`, `dia_emulate`, `dia_storage_inspect`, `dia_storage_mutate`, `dia_perf_trace` |
| `dia-native` | `dia_tab_group_manage`, `dia_context_bundle`, `dia_artifact_cleanup` |

Also exposes 3 **Resources** (`dia://session/state`, `dia://tabs`, `dia://profiles`) and 5 **Prompts** (`dia:debug-page`, `dia:audit-cwv`, `dia:synthesize-tabs`, `dia:auth-cookie-diagnose`, `dia:a11y-check`).

Select presets with `--profile`: `slim` (`core`), `standard` *(default: `core`, `nav`, `interact`, `observe`)*, `devtools`, `dia-power`, or `full`.

## CLI & Configuration

| Command | Description |
| --- | --- |
| `dia-mcp serve [--profile <preset>] [--bound-profile <name>]` | Start the MCP server over stdio. |
| `dia-mcp doctor [--json]` | Run metadata-only diagnostics (never prints cookies, URLs, or tokens). |
| `dia-mcp install --client <antigravity\|claude\|codex\|cursor\|all> [--dry-run]` | Install or preview multi-agent client configuration. |
| `dia-mcp audit verify <file.jsonl>` | Verify integrity of a SHA-256 hash-chained audit log. |
| `dia-mcp trace export <file.jsonl>` | Export redacted audit entries as OpenTelemetry-compatible JSON spans. |
| `dia-mcp kill` / `dia-mcp resume` | Activate or clear the emergency kill switch. |

| Environment Variable | Default | Description |
| --- | --- | --- |
| `DIA_MCP_MODE` | `read-only` | Policy mode: `read-only`, `supervised`, or `allowlist-only`. |
| `DIA_CDP_PORT` | `9333` | Loopback port used by opt-in CDP attach/discovery. |
| `DIA_CDP_HOST` | `127.0.0.1` | Host for opt-in CDP attach/discovery. |
| `PLUGIN_DATA` | `~/.dia-mcp` | Directory storing runtime state, audit logs, and `KILL_SWITCH`. |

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
