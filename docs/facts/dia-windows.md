# Dia Browser Windows Facts

Status: **Documented & Designed — Pending Live Windows Verification.**
Unlike [dia-macos.md](dia-macos.md) (measured directly against `/Applications/Dia.app` v1.63.0),
the items below are sourced from public documentation for The Browser Company's Windows builds
(Arc & Dia 1.0) and standard Chromium Windows contracts.

## Documented Packaging & Integration Patterns

- **Primary packaging (MSIX / WinUI container):**
  `%LOCALAPPDATA%\Packages\TheBrowserCompany.Dia_<package-id>\LocalCache\Local\Dia\User Data\`
- **Standalone / fallback layout:**
  `%LOCALAPPDATA%\Dia\User Data\`
- **Native Messaging Host Registry keys (per-user `HKCU`):**
  - `HKCU\Software\TheBrowserCompany\Dia\NativeMessagingHosts\<host>`
  - `HKCU\Software\Google\Chrome\NativeMessagingHosts\<host>`
- **Local IPC:** Windows Named Pipe (`\\.\pipe\dia-mcp-<user>`) protected with a current-user
  DACL (equivalent to `0600` Unix domain sockets on macOS/Linux).
- **Graceful quit:** Use `WM_CLOSE` rather than POSIX `SIGTERM` (no POSIX signal delivery on Windows).

## Not Yet Measured on a Live Windows Host

Before promoting Windows support past `v0.5` beta, measure and record the following against a
real Windows 11 installation of Dia:

1. **Exact MSIX PackageFamilyName suffix** (confirm `TheBrowserCompany.Dia_*` prefix and whether
   an App Execution Alias `WindowsApps\Dia.exe` is registered).
2. **Default-profile `--remote-debugging-port` behavior** (does Dia Windows bypass Chrome 136+'s
   default-profile restriction like macOS Dia does?).
3. **`DevToolsActivePort` emission** (does Dia Windows write `DevToolsActivePort` under `User Data\`?).
4. **Native Messaging Host lookup order** (verify whether Dia Windows reads `TheBrowserCompany\Dia`,
   `Google\Chrome`, or both).
5. **Named Pipe DACL enforcement** in the `v0.5` Native Messaging Host binary.
