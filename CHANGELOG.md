# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Complete Cross-OS-First architecture separating core transports (`extension-nmh`, `cdp-isolated`, `cdp-attach`) from orthogonal `PlatformAdapter` OS adapters (`MacOsPlatformAdapter`, `WindowsPlatformAdapter`, `LinuxPlatformAdapter`).
- Core security & perception modules (`AxTreeDistiller` + incremental `diffSnapshots`, `TaintTracker`, `isSensitiveField` / `computeRedactionBoxes`, persistent `0600` `AuditFileStore`).
- Cross-OS local IPC transport (`LocalIpcServer` / `LocalIpcClient` with 4-byte LE Native Messaging framing, HMAC-SHA256 handshake, 6-digit pairing code, Unix socket `0600` / Windows named pipe) plus `DiaExtensionDriver`, `nmh-host.mjs`, and upgraded MV3 `background.js`.
- CDP engine (`PipeCdpTransport`, `WebSocketCdpTransport`, `CdpSession`, bounded `RingBuffer`, `DiaIsolatedCdpDriver` with `/User Data` guard, `DiaCdpLiveDriver` with CWV `summarizePerfTrace`, and `AppleScriptTabBackup`).
- Complete 37-tool MCP suite across 6 toolsets (`core`, `nav`, `interact`, `observe`, `devtools`, `dia-native`) with explicit MCP annotations, 3 MCP Resources (`dia://session/state`, `dia://tabs`, `dia://profiles`), and 5 MCP Prompts.
- `TabLeaseManager` daemon module, real idempotent multi-agent `installForClient()` (Antigravity, Claude, Codex, Cursor), and CLI commands `dia-mcp audit verify` and `dia-mcp trace export`.
- Two additional shared skills (`dia-cwv-perf-audit`, `dia-auth-cookie-debug`), loop-safe Antigravity `Stop` hook, and end-to-end in-memory MCP contract tests.
- Native draw.io architecture diagram (`docs/diagrams/architecture.drawio` + `.drawio.svg`) and `docs/facts/dia-windows.md`.
- Initial `v0.1.0` monorepo foundation, supply-chain-hardened CI/Release/Conformance workflows, and governance docs.

[Unreleased]: https://github.com/Mike20403/dia-mcp/commits/main
