# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Initial `v0.1.0` multi-agent monorepo foundation (`packages/core`, `packages/drivers`, `packages/mcp-server`, `packages/extension`).
- Fail-closed `PolicyEnforcementPoint`, URL scheme firewall, sensitive domain denylist, profile lock, random 128-bit nonce untrusted content framing, secret/cookie/header redactors, and SHA-256 hash-chained audit log.
- Tier 1 macOS AppleScript (`Dia.sdef`) driver with injectable runner and capability-based `TransportRouter`.
- MCP server CLI (`serve`, `doctor`, `kill`, `resume`, `install --client <antigravity|claude|codex|cursor|all>`) with toolset presets and MCP annotations.
- Single-source-of-truth multi-agent adapter generator (`scripts/build-adapters.mjs`) supporting Antigravity, Claude Code, Cursor, and Codex plus shared `agentskills.io` skills.
- Optional MV3 Companion Extension scaffold and Native Messaging Host installer targeting verified `ArcCore` paths.
- Supply-chain-hardened GitHub Actions CI, Release (`guard` job + OIDC provenance ready), Conformance, and Dependabot workflows.

[Unreleased]: https://github.com/Mike20403/dia-mcp/commits/main
