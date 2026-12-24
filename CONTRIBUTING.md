# Contributing

Thank you for contributing to `dia-mcp`! Everyone participating follows the
[Code of Conduct](CODE_OF_CONDUCT.md). Send changes as pull requests against `main`.
Report security vulnerabilities privately as described in [SECURITY.md](SECURITY.md) — never
in a public issue.

Before running tests or scripts, read the [Never list in AGENTS.md](AGENTS.md#never). It
applies to both humans and AI agents.

## Setup

Requirements:
- Node.js >= 20.10.0 (recommended: Node 22 or 24 LTS)
- pnpm 10+

```bash
pnpm install
pnpm check
```

## Rules

1. **Red before green:** Before changing behavior, write or find a test that fails against the
   current code, then make that test pass.
2. **Never touch live Dia in unit tests:** Inject a mock `OsascriptRunner` or transport driver.
3. **Keep adapters generated:** Modify `adapters/shared/` or `skills/`, then run
   `pnpm adapters:build`. CI fails if generated files drift.
4. **Update `CHANGELOG.md`:** Add a concise entry under `## [Unreleased]` for any user-visible
   change.
5. **Conventional Commits:** Prefix commit messages (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).

## Local Verification

```bash
pnpm lint            # Biome format & lint check
pnpm typecheck       # TypeScript strict check across all packages
pnpm test            # Vitest unit & contract tests
pnpm build           # Compile all workspace packages
pnpm adapters:check  # Verify multi-agent adapter manifests are up to date
```
