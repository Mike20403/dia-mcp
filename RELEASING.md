# Releasing

A Git tag triggers `.github/workflows/release.yml`. Its `guard` job runs
`.github/scripts/release-kind.sh` and refuses any tag that disagrees with the version in
`package.json` or lacks a matching changelog entry (for non-rc releases).

| Tag | `package.json` | Kind | GitHub Release | npm (if enabled) |
| --- | --- | --- | --- | --- |
| `v0.2.0` | `0.2.0` | `full` | Yes (latest) | Yes (`--provenance`) |
| `v0.2.0-rc1` | `0.2.0` | `rc` | Pre-release | No |
| `v0.2.0-beta.1` | `0.2.0-beta.1` | `beta` | Pre-release | Yes (`--tag beta`) |

## Prepare a Release

1. Update `"version"` in root `package.json`, `packages/*/package.json`,
   `adapters/shared/manifest-source.json`, and `server.json`.
2. Run `pnpm adapters:build && pnpm check`.
3. In `CHANGELOG.md`, add `## [<version>] - YYYY-MM-DD` directly under `## [Unreleased]` and
   update the comparison links at the bottom.
4. Commit and push to `main`. Wait for CI to pass.
5. Tag and push:
   ```bash
   git tag -a v<version> -m "Release v<version>"
   git push origin v<version>
   ```

## Release Artifacts

Every tagged release publishes:
- `dia-mcp-antigravity-plugin-v<version>.tar.gz`
- `dia-mcp-claude-plugin-v<version>.tar.gz`
- `dia-mcp-cursor-plugin-v<version>.tar.gz`
- `dia-mcp-extension-v<version>.zip`
- `SHA256SUMS.txt`

npm publishing runs with OIDC Trusted Publishing (`id-token: write` and `--provenance`) when
the repository variable `NPM_PUBLISH_ENABLED` is set to `true`.
